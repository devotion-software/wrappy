import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { db } from './db';
import { friend, item, itemClaim, itemClaimWith, itemList, listShare, listViewer, user } from './db/schema';
import { getListAccess, usersWhoCanSee, type ListRow } from './access';
import { fromCents, isFull, pledgedCents, toCents } from './claimView';
import { normalisePrice } from './linkMeta';
import { formatPrice } from '#lib/format';
import { openedOccasions, pickOccasion } from './occasions';

const isOpened = async (occasionId: string | null) => !!occasionId && (await openedOccasions([occasionId])).has(occasionId);

const claimFail = (itemId: string, message: string, status = 400) => fail(status, { claimError: { itemId, message } });

/** A signed-in guest acting on an item that's on list `params.id`. */
async function guestItem(event: RequestEvent, fd: FormData) {
	const listId = (event.params as { id: string }).id;
	const me = event.locals.user;
	if (!me) redirect(303, `/signin?next=${encodeURIComponent(`/lists/${listId}`)}`);
	const access = await getListAccess(listId, { id: me.id, email: me.email }, event.cookies);
	if (!access) error(404, 'List not found');
	if (access.isOwner) error(403, "You can't claim gifts on your own list.");
	const itemId = String(fd.get('itemId') ?? '');
	const [row] = await db
		.select({ id: item.id, ownerId: item.ownerId })
		.from(itemList)
		.innerJoin(item, eq(item.id, itemList.itemId))
		.where(and(eq(itemList.listId, access.list.id), eq(itemList.itemId, itemId), isNull(item.archivedAt)))
		.limit(1);
	if (!row) error(404, 'Item not found');
	if (row.ownerId === me.id) error(403, "You can't claim your own gifts.");
	return { me, itemId, listId: access.list.id, list: access.list };
}

/**
 * Who `meId` can say a present on list `l` is also from: people it's shared with, people who have
 * opened it, and `meId`'s friends, as long as they can see the list. Never the owner. Secret Santa
 * presents are only ever from the Santa.
 */
export async function coGiverOptions(l: ListRow, meId: string): Promise<{ id: string; name: string }[]> {
	if (l.santaId) return [];
	const [shared, viewed, friends] = await Promise.all([
		db.select({ id: listShare.userId }).from(listShare).where(eq(listShare.listId, l.id)),
		db.select({ id: listViewer.userId }).from(listViewer).where(eq(listViewer.listId, l.id)),
		db.select({ id: friend.friendId }).from(friend).where(eq(friend.userId, meId))
	]);
	const ids = [...new Set([...shared, ...viewed, ...friends].map((r) => r.id).filter((id): id is string => !!id))].filter(
		(id) => id !== meId && id !== l.ownerId
	);
	const canSee = await usersWhoCanSee(l, ids);
	const visible = ids.filter((id) => canSee.has(id));
	if (!visible.length) return [];
	return db
		.select({ id: user.id, name: user.name })
		.from(user)
		.where(and(inArray(user.id, visible), ne(user.name, '')))
		.orderBy(asc(user.name));
}

/**
 * Reserve ("buying") or mark bought. Each claimer takes one of the item's `quantity` (one by
 * default; null means any number). The item row is locked while we count, so two people can't
 * both take the last one.
 */
async function setClaim(event: RequestEvent, status: 'buying' | 'bought') {
	const fd = await event.request.formData();
	const { me, itemId, listId } = await guestItem(event, fd);
	// A list with occasions needs to know which one it's for. Marking an existing claim bought keeps its occasion.
	const occ = fd.has('occasionId') || status === 'buying' ? await pickOccasion(listId, fd.get('occasionId')) : null;
	if (occ && 'error' in occ) return claimFail(itemId, occ.error);
	const occasionId = occ?.occasionId;
	const outcome = await db.transaction(async (tx) => {
		const [it] = await tx
			.select({ quantity: item.quantity, groupGift: item.groupGift, price: item.price })
			.from(item)
			.where(eq(item.id, itemId))
			.for('update');
		const claims = await tx.select().from(itemClaim).where(eq(itemClaim.itemId, itemId));
		const mine = claims.find((c) => c.userId === me.id);
		if (mine) {
			// Once its occasion is opened the owner has seen it: it stays put.
			const move = occasionId !== undefined && occasionId !== mine.occasionId && !(await isOpened(mine.occasionId));
			if (mine.status !== status || move) {
				await tx
					.update(itemClaim)
					.set({ status, ...(move ? { occasionId } : {}) })
					.where(and(eq(itemClaim.itemId, itemId), eq(itemClaim.userId, me.id)));
			}
			return 'ok';
		}
		// Group gifts are joined with an amount (chipIn), not claimed outright.
		if (it.groupGift && it.price !== null) return 'needsAmount';
		if (isFull(it, claims)) return 'full';
		// "Mark as bought" straight away (no form field) on a list with occasions still needs one.
		if (occasionId === undefined) {
			const picked = await pickOccasion(listId, null);
			if ('error' in picked) return 'needsOccasion';
			await tx.insert(itemClaim).values({ itemId, userId: me.id, status, occasionId: picked.occasionId });
			return 'ok';
		}
		await tx.insert(itemClaim).values({ itemId, userId: me.id, status, occasionId });
		return 'ok';
	});
	if (outcome === 'full') return claimFail(itemId, 'Someone else got there first.', 409);
	if (outcome === 'needsAmount') return claimFail(itemId, "Say how much you'd like to chip in.");
	if (outcome === 'needsOccasion') return claimFail(itemId, 'Say which occasion it’s for.');
	return { claimed: itemId };
}

/**
 * Chip in towards a group gift, or change how much. The total can't go past the price; the item
 * row is locked while we add it up.
 */
async function chipIn(event: RequestEvent) {
	const fd = await event.request.formData();
	const { me, itemId, listId } = await guestItem(event, fd);
	const occ = await pickOccasion(listId, fd.get('occasionId'));
	if ('error' in occ) return claimFail(itemId, occ.error);
	const amount = normalisePrice(String(fd.get('amount') ?? ''));
	if (!amount || toCents(amount) <= 0) return claimFail(itemId, 'Enter an amount, like 20.');
	const outcome = await db.transaction(async (tx) => {
		const [it] = await tx
			.select({ groupGift: item.groupGift, price: item.price, currency: item.currency })
			.from(item)
			.where(eq(item.id, itemId))
			.for('update');
		if (!it.groupGift || it.price === null) return { error: "This one isn't a group gift." };
		const claims = await tx.select().from(itemClaim).where(eq(itemClaim.itemId, itemId));
		const mine = claims.find((c) => c.userId === me.id);
		const left = toCents(it.price) - pledgedCents(claims.filter((c) => c.userId !== me.id));
		if (left <= 0) return { full: true };
		if (toCents(amount) > left) {
			return { error: `Only ${formatPrice(fromCents(left), it.currency)} is left to chip in.` };
		}
		if (mine) {
			const move = !(await isOpened(mine.occasionId));
			await tx
				.update(itemClaim)
				.set({ amount, ...(move ? { occasionId: occ.occasionId } : {}) })
				.where(and(eq(itemClaim.itemId, itemId), eq(itemClaim.userId, me.id)));
		} else {
			await tx.insert(itemClaim).values({ itemId, userId: me.id, status: 'buying', amount, occasionId: occ.occasionId });
		}
		return { ok: true };
	});
	if ('full' in outcome) return claimFail(itemId, "It's all covered already.", 409);
	if ('error' in outcome) return claimFail(itemId, outcome.error!);
	return { claimed: itemId };
}

export const claimActions = {
	claim: (event: RequestEvent) => setClaim(event, 'buying'),
	bought: (event: RequestEvent) => setClaim(event, 'bought'),
	chipIn,
	/** Change which occasion your present is for. */
	setOccasion: async (event: RequestEvent) => {
		const fd = await event.request.formData();
		const { me, itemId, listId } = await guestItem(event, fd);
		const occ = await pickOccasion(listId, fd.get('occasionId'));
		if ('error' in occ) return claimFail(itemId, occ.error);
		const [current] = await db
			.select({ occasionId: itemClaim.occasionId })
			.from(itemClaim)
			.where(and(eq(itemClaim.itemId, itemId), eq(itemClaim.userId, me.id)));
		if (!current) return claimFail(itemId, "You're not getting this one.");
		if (await isOpened(current.occasionId)) return claimFail(itemId, 'Those presents have been opened, so it stays where it is.');
		await db
			.update(itemClaim)
			.set({ occasionId: occ.occasionId })
			.where(and(eq(itemClaim.itemId, itemId), eq(itemClaim.userId, me.id)));
		return { occasionSet: itemId };
	},
	/**
	 * Say who else your present is from (replaces the list; none means just you). Not for group
	 * gifts, where everyone chips in for themselves.
	 */
	setWith: async (event: RequestEvent) => {
		const fd = await event.request.formData();
		const { me, itemId, list: l } = await guestItem(event, fd);
		const [claim] = await db
			.select({ groupGift: item.groupGift, price: item.price })
			.from(itemClaim)
			.innerJoin(item, eq(item.id, itemClaim.itemId))
			.where(and(eq(itemClaim.itemId, itemId), eq(itemClaim.userId, me.id)));
		if (!claim) return claimFail(itemId, "You're not getting this one.");
		if (claim.groupGift && claim.price !== null) return claimFail(itemId, 'Everyone chips in for themselves on a group gift.');
		const wanted = [...new Set(fd.getAll('userId').map(String).filter(Boolean))];
		const allowed = new Set((await coGiverOptions(l, me.id)).map((p) => p.id));
		// Someone already on it who has since lost the list can stay; nobody new who can't see it.
		const current = await db
			.select({ userId: itemClaimWith.userId })
			.from(itemClaimWith)
			.where(and(eq(itemClaimWith.itemId, itemId), eq(itemClaimWith.claimerId, me.id)));
		const kept = new Set(current.map((c) => c.userId));
		if (wanted.some((id) => !allowed.has(id) && !kept.has(id))) return claimFail(itemId, 'Pick people who can see this list.');
		await db.transaction(async (tx) => {
			await tx.delete(itemClaimWith).where(and(eq(itemClaimWith.itemId, itemId), eq(itemClaimWith.claimerId, me.id)));
			if (wanted.length) {
				await tx.insert(itemClaimWith).values(wanted.map((userId) => ({ itemId, claimerId: me.id, userId })));
			}
		});
		return { withSet: itemId };
	},
	unclaim: async (event: RequestEvent) => {
		const { me, itemId } = await guestItem(event, await event.request.formData());
		await db.delete(itemClaim).where(and(eq(itemClaim.itemId, itemId), eq(itemClaim.userId, me.id)));
		return { unclaimed: itemId };
	}
};
