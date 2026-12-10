import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';
import { db } from './db';
import { listExtra, listExtraWith, user } from './db/schema';
import { getListAccess, usersWhoCanSee, type ListRow } from './access';
import { newId } from './ids';
import { openedOccasions, pickOccasion } from './occasions';
import { needsConfirming } from '#lib/server/confirmed';
import { normalisePrice } from './linkMeta';
import { joinNames, toCurrency } from '#lib/format';
import { coGiverOptions } from './claims';

/**
 * Guests' additions that aren't on the list, which the owner never sees on the list page:
 *  - ideas ("she'd love the matching gloves") that anyone can claim, like a normal item;
 *  - things a guest already got, which are ideas they claimed as bought when adding them.
 * A Bought one turns up in Presents received once revealed, like a Bought claim (gifts.allReceived).
 */
export interface ExtraView {
	id: string;
	title: string;
	/** Whoever added it, when they can still see this list (as for claims). */
	byName: string | null;
	/** You added it. */
	mine: boolean;
	/** What you noted it costs. Only ever sent to whoever added it. */
	price: { amount: string; currency: string } | null;
	/** Nobody's getting it yet, or you're getting it, so the adder can still rename or remove it. */
	editable: boolean;
	claim: {
		status: 'buying' | 'bought';
		/** You're the one getting it. */
		mine: boolean;
		/**
		 * Whoever's getting it, when they can still see this list, with anyone else it's from who
		 * can too ("Sam & Alex"). When it's from you too, everyone else it's from.
		 */
		byName: string | null;
		/** Who else it's from, when it's yours (you chose them). */
		with: { id: string; name: string }[];
		/** Someone else is getting it and said it's from you too. */
		withYou?: true;
		occasionId: string | null;
		/** Its occasion has been opened: the owner has seen it, so it stays put. */
		locked: boolean;
	} | null;
}

export const MAX_EXTRAS_PER_PERSON = 20;

const claimer = alias(user, 'claimer');

/** Extras on a list for a signed-in guest. Owners and signed-out visitors get none. */
export async function loadExtras(l: ListRow, viewerId: string | null): Promise<ExtraView[]> {
	if (!viewerId || viewerId === l.ownerId || l.santaId) return [];
	const rows = await db
		.select({
			id: listExtra.id,
			title: listExtra.title,
			price: listExtra.price,
			currency: listExtra.currency,
			userId: listExtra.userId,
			name: user.name,
			claimerId: listExtra.claimerId,
			claimerName: claimer.name,
			status: listExtra.status,
			occasionId: listExtra.occasionId
		})
		.from(listExtra)
		.innerJoin(user, eq(user.id, listExtra.userId))
		.leftJoin(claimer, eq(claimer.id, listExtra.claimerId))
		.where(eq(listExtra.listId, l.id))
		.orderBy(asc(listExtra.createdAt));
	if (!rows.length) return [];
	const claimedIds = rows.filter((r) => r.claimerId && r.status).map((r) => r.id);
	const withRows = claimedIds.length
		? await db
				.select({ extraId: listExtraWith.extraId, id: user.id, name: user.name })
				.from(listExtraWith)
				.innerJoin(user, eq(user.id, listExtraWith.userId))
				.where(inArray(listExtraWith.extraId, claimedIds))
				.orderBy(asc(user.name))
		: [];
	const withOf = (extraId: string) => withRows.filter((w) => w.extraId === extraId).map((w) => ({ id: w.id, name: w.name }));
	const [canSee, opened] = await Promise.all([
		usersWhoCanSee(l, [
			...new Set([...rows.flatMap((r) => (r.claimerId ? [r.userId, r.claimerId] : [r.userId])), ...withRows.map((w) => w.id)])
		]),
		openedOccasions(rows.map((r) => r.occasionId))
	]);
	/** As viewClaim does for list items. */
	const claimView = (r: (typeof rows)[number]) => {
		const co = withOf(r.id);
		if (r.claimerId === viewerId) return { mine: true, byName: null, with: co };
		if (co.some((w) => w.id === viewerId)) {
			const names = [r.claimerName ?? '', ...co.filter((w) => w.id !== viewerId).map((w) => w.name)].filter(Boolean);
			return { mine: false, byName: joinNames(names) || null, with: [], withYou: true as const };
		}
		if (!canSee.has(r.claimerId!)) return { mine: false, byName: null, with: [] };
		const named = co.filter((w) => canSee.has(w.id)).map((w) => w.name);
		return { mine: false, byName: joinNames([r.claimerName ?? '', ...named].filter(Boolean)) || null, with: [] };
	};
	return rows.map((r) => {
		const claimed = !!r.claimerId && !!r.status;
		return {
			id: r.id,
			title: r.title,
			byName: canSee.has(r.userId) ? r.name : null,
			mine: r.userId === viewerId,
			price: r.userId === viewerId && r.price !== null ? { amount: r.price, currency: r.currency ?? 'GBP' } : null,
			editable: !claimed || r.claimerId === viewerId,
			claim: claimed
				? {
						status: r.status!,
						...claimView(r),
						occasionId: r.occasionId,
						locked: !!r.occasionId && opened.has(r.occasionId)
					}
				: null
		};
	});
}

const extraFail = (message: string, extraId: string | null = null) => fail(400, { extraError: message, extraId });

async function guestList(event: RequestEvent) {
	const listId = (event.params as { id: string }).id;
	const me = event.locals.user;
	if (!me) redirect(303, `/signin?next=${encodeURIComponent(`/lists/${listId}`)}`);
	const access = await getListAccess(listId, { id: me.id, email: me.email }, event.cookies);
	if (!access) error(404, 'List not found');
	if (access.isOwner) error(403, "Only guests can add things that aren't on the list.");
	if (access.list.santaId) error(400, 'Secret Santa lists only have the items on them.');
	return { me, l: access.list };
}

/** The extra a form names, on this list. */
async function extraOn(listId: string, fd: FormData) {
	const id = String(fd.get('extraId') ?? '');
	const [x] = await db
		.select()
		.from(listExtra)
		.where(and(eq(listExtra.id, id), eq(listExtra.listId, listId)))
		.limit(1);
	if (!x) error(404, 'Not found');
	return x;
}

const isClaimed = (x: { claimerId: string | null; status: string | null }) => !!x.claimerId && !!x.status;
const isOpened = async (occasionId: string | null) => !!occasionId && (await openedOccasions([occasionId])).has(occasionId);

/** The optional price field: blank clears it. In the adder's own currency. */
function cleanPrice(fd: FormData, currency: string | null | undefined): { price: string | null; currency: string | null } | { error: string } {
	const raw = String(fd.get('price') ?? '').trim();
	if (!raw) return { price: null, currency: null };
	const price = normalisePrice(raw);
	if (price === null) return { error: 'Enter the price as a number, like 12.50.' };
	return { price, currency: toCurrency(fd.get('currency'), currency ?? null) };
}

function cleanTitle(fd: FormData): { title: string } | { error: string } {
	const title = String(fd.get('title') ?? '').trim();
	if (!title) return { error: 'Say what it is.' };
	if (title.length > 200) return { error: 'Keep it under 200 characters.' };
	return { title };
}

export const extraActions = {
	/** Add an idea (`as=idea`), or something you've already got (claimed by you as bought). */
	addExtra: async (event: RequestEvent) => {
		const { me, l } = await guestList(event);
		const fd = await event.request.formData();
		const t = cleanTitle(fd);
		if ('error' in t) return extraFail(t.error);
		const p = cleanPrice(fd, me.currency);
		if ('error' in p) return extraFail(p.error);
		const idea = fd.get('as') === 'idea';
		const occ = idea ? { occasionId: null } : await pickOccasion(l.id, fd.get('occasionId'));
		if ('error' in occ) return extraFail(occ.error);
		const mine = await db
			.select({ id: listExtra.id })
			.from(listExtra)
			.where(and(eq(listExtra.listId, l.id), eq(listExtra.userId, me.id)));
		if (mine.length >= MAX_EXTRAS_PER_PERSON) return extraFail(`You can add up to ${MAX_EXTRAS_PER_PERSON} of these to a list.`);
		await db.insert(listExtra).values({
			id: newId(),
			listId: l.id,
			userId: me.id,
			title: t.title,
			price: p.price,
			currency: p.currency,
			...(idea ? {} : { claimerId: me.id, status: 'bought' as const, occasionId: occ.occasionId })
		});
		return { extraAdded: true };
	},

	/** Rename something you added, and (if you're getting it) move it to another occasion. */
	editExtra: async (event: RequestEvent) => {
		const { me, l } = await guestList(event);
		const fd = await event.request.formData();
		const x = await extraOn(l.id, fd);
		if (x.userId !== me.id) return extraFail('Only the person who added it can change it.', x.id);
		if (isClaimed(x) && x.claimerId !== me.id) return extraFail("Someone's getting this now, so it stays as it is.", x.id);
		const t = cleanTitle(fd);
		if ('error' in t) return extraFail(t.error, x.id);
		// Forms without a price field (older pages) leave it as it is.
		const p = fd.has('price') ? cleanPrice(fd, x.currency ?? event.locals.user!.currency) : { price: x.price, currency: x.currency };
		if ('error' in p) return extraFail(p.error, x.id);
		let occasionId = x.occasionId;
		if (isClaimed(x) && fd.has('occasionId') && String(fd.get('occasionId')) !== (x.occasionId ?? '')) {
			if (await isOpened(x.occasionId)) return extraFail('Those presents have been opened, so it stays where it is.', x.id);
			const occ = await pickOccasion(l.id, fd.get('occasionId'));
			if ('error' in occ) return extraFail(occ.error, x.id);
			occasionId = occ.occasionId;
		}
		await db.update(listExtra).set({ title: t.title, price: p.price, currency: p.currency, occasionId }).where(eq(listExtra.id, x.id));
		return { extraEdited: x.id };
	},

	removeExtra: needsConfirming(async (event: RequestEvent) => {
		const { me, l } = await guestList(event);
		const x = await extraOn(l.id, await event.request.formData());
		if (x.userId !== me.id) return extraFail('Only the person who added it can remove it.', x.id);
		if (isClaimed(x) && x.claimerId !== me.id) return extraFail("Someone's getting this now, so it stays.", x.id);
		await db.delete(listExtra).where(eq(listExtra.id, x.id));
		return { extraRemoved: true };
	}),

	/** "I'll get it" (buying) or "Mark as bought" on an idea. One person at a time, like a normal item. */
	claimExtra: (event: RequestEvent) => setExtraClaim(event, 'buying'),
	boughtExtra: (event: RequestEvent) => setExtraClaim(event, 'bought'),

	/** Move your claim on an idea to another occasion. */
	setExtraOccasion: async (event: RequestEvent) => {
		const { me, l } = await guestList(event);
		const fd = await event.request.formData();
		const x = await extraOn(l.id, fd);
		if (x.claimerId !== me.id || !x.status) return extraFail("You're not getting this one.", x.id);
		if (await isOpened(x.occasionId)) return extraFail('Those presents have been opened, so it stays where it is.', x.id);
		const occ = await pickOccasion(l.id, fd.get('occasionId'));
		if ('error' in occ) return extraFail(occ.error, x.id);
		await db.update(listExtra).set({ occasionId: occ.occasionId }).where(eq(listExtra.id, x.id));
		return { extraOccasionSet: x.id };
	},

	/** Stop getting it: it goes back to being an idea anyone can claim. */
	unclaimExtra: async (event: RequestEvent) => {
		const { me, l } = await guestList(event);
		const x = await extraOn(l.id, await event.request.formData());
		if (x.claimerId === me.id) {
			if (await isOpened(x.occasionId)) return extraFail('Those presents have been opened, so it stays.', x.id);
			await db.transaction(async (tx) => {
				await tx.update(listExtra).set({ claimerId: null, status: null, occasionId: null }).where(eq(listExtra.id, x.id));
				await tx.delete(listExtraWith).where(eq(listExtraWith.extraId, x.id));
			});
		}
		return { extraUnclaimed: x.id };
	},

	/** Say who else something you're getting is from (replaces the list; none means just you). */
	setExtraWith: async (event: RequestEvent) => {
		const { me, l } = await guestList(event);
		const fd = await event.request.formData();
		const x = await extraOn(l.id, fd);
		if (x.claimerId !== me.id || !x.status) return extraFail("You're not getting this one.", x.id);
		const wanted = [...new Set(fd.getAll('userId').map(String).filter(Boolean))];
		const allowed = new Set((await coGiverOptions(l, me.id)).map((p) => p.id));
		// Someone already on it who has since lost the list can stay; nobody new who can't see it.
		const current = await db.select({ userId: listExtraWith.userId }).from(listExtraWith).where(eq(listExtraWith.extraId, x.id));
		const kept = new Set(current.map((c) => c.userId));
		if (wanted.some((id) => !allowed.has(id) && !kept.has(id))) return extraFail('Pick people who can see this list.', x.id);
		await db.transaction(async (tx) => {
			await tx.delete(listExtraWith).where(eq(listExtraWith.extraId, x.id));
			if (wanted.length) await tx.insert(listExtraWith).values(wanted.map((userId) => ({ extraId: x.id, userId })));
		});
		return { extraWithSet: x.id };
	}
};

async function setExtraClaim(event: RequestEvent, status: 'buying' | 'bought') {
	const { me, l } = await guestList(event);
	const fd = await event.request.formData();
	const x = await extraOn(l.id, fd);
	const mineAlready = x.claimerId === me.id && !!x.status;
	// A new claim needs an occasion (on a list with them); marking yours bought keeps its own.
	const occ = !mineAlready || fd.has('occasionId') ? await pickOccasion(l.id, fd.get('occasionId')) : null;
	if (occ && 'error' in occ) return extraFail(occ.error, x.id);
	const outcome = await db.transaction(async (tx) => {
		const [row] = await tx.select().from(listExtra).where(eq(listExtra.id, x.id)).for('update');
		if (isClaimed(row) && row.claimerId !== me.id) return 'taken';
		const move = occ && occ.occasionId !== row.occasionId && !(isClaimed(row) && (await isOpened(row.occasionId)));
		await tx
			.update(listExtra)
			.set({ claimerId: me.id, status, ...(move || !isClaimed(row) ? { occasionId: occ?.occasionId ?? null } : {}) })
			.where(eq(listExtra.id, x.id));
		return 'ok';
	});
	if (outcome === 'taken') return fail(409, { extraError: 'Someone else got there first.', extraId: x.id });
	return { extraClaimed: x.id };
}
