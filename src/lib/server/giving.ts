import { fail, type RequestEvent } from '@sveltejs/kit';
import { and, asc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { db } from './db';
import {
	giftBudget,
	item,
	itemClaim,
	itemClaimWith,
	itemImage,
	itemLink,
	itemList,
	list,
	listExtra,
	listExtraWith,
	listOccasion,
	receivedFrom,
	user
} from './db/schema';
import { hasStandingAccess, type ListRow } from './access';
import { fromCents, revealedToOwner, toCents, type ClaimStatus } from './claimView';
import { hostOf } from './lists';
import { normalisePrice } from './linkMeta';
import { isoDay } from './reminders';
import { imageUrl } from '#lib/images';
import { toCurrency } from '#lib/format';
import { alias } from 'drizzle-orm/mysql-core';

/**
 * "Presents I'm giving": everything the viewer has said they'll get, across everyone's lists.
 * It only ever reads the viewer's own claims, so there's nothing here to hide from anyone.
 */

export interface GivingPresent {
	kind: 'item' | 'idea';
	/** item.id or list_extra.id. */
	id: string;
	title: string;
	status: ClaimStatus;
	/** What it costs the viewer: the item's price, their share of a group gift, or the price they noted on an idea they added. */
	cost: string | null;
	currency: string;
	/** Group gifts: what the viewer is putting in towards the whole price. */
	group: { mine: string; target: string } | null;
	cover: string | null;
	link: { url: string; host: string } | null;
	/** A list the viewer can still see that has it, for links and actions. Null once it's gone or unshared. */
	listId: string | null;
	/** The owner has opened it (its occasion, or "received from" the viewer). Nothing left to do. */
	given: boolean;
	/** Who else it's from, besides the viewer. */
	with: string[];
	/**
	 * Someone else is getting it and said it's from the viewer too: their name. The viewer can't
	 * change it and it doesn't count towards what they've spent.
	 */
	by: string | null;
}

export interface GivingGroup {
	/** Occasion id, `list:<id>`, or `none`. */
	key: string;
	/** Occasion name, else the list's title. Null when it's on no list the viewer can see. */
	name: string | null;
	date: string | null;
	listId: string | null;
	presents: GivingPresent[];
}

export interface GivingPerson {
	id: string;
	name: string;
	groups: GivingGroup[];
	/** Total cost, per currency (most people only ever see one). */
	spent: { currency: string; amount: string }[];
	/** How many presents have no price to add up. */
	unpriced: number;
	budget: { amount: string; currency: string } | null;
	/** Every present has been opened. */
	allGiven: boolean;
	/** The soonest date still to come among presents not yet given, for ordering. */
	next: string | null;
}

/** One present before grouping, with where it sits. */
export interface RawPresent extends GivingPresent {
	ownerId: string;
	ownerName: string;
	occasion: { id: string; name: string; date: string; listId: string } | null;
	list: { id: string; title: string; date: string | null } | null;
}

/** Group presents by person and then occasion (or list), and add up what's been spent. */
export function groupPresents(
	presents: RawPresent[],
	budgets: Map<string, { amount: string; currency: string }>,
	today: string
): GivingPerson[] {
	const people = new Map<string, { name: string; groups: Map<string, GivingGroup>; all: GivingPresent[] }>();
	for (const p of presents) {
		const person = people.get(p.ownerId) ?? { name: p.ownerName, groups: new Map<string, GivingGroup>(), all: [] as GivingPresent[] };
		people.set(p.ownerId, person);
		const g: Omit<GivingGroup, 'presents'> = p.occasion
			? { key: p.occasion.id, name: p.occasion.name, date: p.occasion.date, listId: p.listId }
			: p.list
				? { key: `list:${p.list.id}`, name: p.list.title, date: p.list.date, listId: p.list.id }
				: { key: 'none', name: null, date: null, listId: null };
		const group = person.groups.get(g.key) ?? { ...g, presents: [] };
		person.groups.set(g.key, group);
		const { ownerId: _o, ownerName: _n, occasion: _oc, list: _l, ...present } = p;
		group.presents.push(present);
		person.all.push(present);
	}

	const byDate = (a: { date: string | null }, b: { date: string | null }) =>
		(a.date ?? '9999') < (b.date ?? '9999') ? -1 : (a.date ?? '9999') > (b.date ?? '9999') ? 1 : 0;

	const out: GivingPerson[] = [...people].map(([id, p]) => {
		const totals = new Map<string, number>();
		let unpriced = 0;
		for (const x of p.all) {
			if (x.by) continue;
			if (x.cost === null) unpriced++;
			else totals.set(x.currency, (totals.get(x.currency) ?? 0) + toCents(x.cost));
		}
		const groups = [...p.groups.values()].sort(byDate);
		const upcoming = groups
			.filter((g) => g.date && g.date >= today && g.presents.some((x) => !x.given))
			.map((g) => g.date!);
		return {
			id,
			name: p.name,
			groups,
			spent: [...totals].map(([currency, cents]) => ({ currency, amount: fromCents(cents) })),
			unpriced,
			budget: budgets.get(id) ?? null,
			allGiven: p.all.every((x) => x.given),
			next: upcoming[0] ?? null
		};
	});
	// Soonest first; then people with no date coming up; everyone already given goes last.
	return out.sort(
		(a, b) =>
			Number(a.allGiven) - Number(b.allGiven) ||
			byDate({ date: a.next }, { date: b.next }) ||
			a.name.localeCompare(b.name)
	);
}

/** Everything `me` is getting for other people, grouped for the page. */
export async function loadGiving(me: { id: string; email: string }): Promise<GivingPerson[]> {
	const claimer = alias(user, 'claimer');
	const [ownClaims, ownIdeas, joint, jointIdeas] = await Promise.all([
		db
			.select({
				itemId: item.id,
				title: item.title,
				price: item.price,
				currency: item.currency,
				groupGift: item.groupGift,
				ownerId: item.ownerId,
				ownerName: user.name,
				status: itemClaim.status,
				amount: itemClaim.amount,
				occasionId: itemClaim.occasionId
			})
			.from(itemClaim)
			.innerJoin(item, eq(item.id, itemClaim.itemId))
			.innerJoin(user, eq(user.id, item.ownerId))
			// An archived item is hidden from guests everywhere else, so here too.
			.where(and(eq(itemClaim.userId, me.id), isNull(item.archivedAt))),
		db
			.select({ extra: listExtra, list, ownerName: user.name })
			.from(listExtra)
			.innerJoin(list, eq(list.id, listExtra.listId))
			.innerJoin(user, eq(user.id, list.ownerId))
			.where(and(eq(listExtra.claimerId, me.id), isNotNull(listExtra.status))),
		// Other people's presents that they've said are from me too.
		db
			.select({
				itemId: item.id,
				title: item.title,
				price: item.price,
				currency: item.currency,
				groupGift: item.groupGift,
				ownerId: item.ownerId,
				ownerName: user.name,
				status: itemClaim.status,
				amount: itemClaim.amount,
				occasionId: itemClaim.occasionId,
				claimerId: itemClaim.userId,
				claimerName: claimer.name
			})
			.from(itemClaimWith)
			.innerJoin(itemClaim, and(eq(itemClaim.itemId, itemClaimWith.itemId), eq(itemClaim.userId, itemClaimWith.claimerId)))
			.innerJoin(item, eq(item.id, itemClaim.itemId))
			.innerJoin(user, eq(user.id, item.ownerId))
			.innerJoin(claimer, eq(claimer.id, itemClaim.userId))
			.where(and(eq(itemClaimWith.userId, me.id), isNull(item.archivedAt))),
		// Things that aren't on a list that someone else is getting and said are from me too.
		db
			.select({ extra: listExtra, list, ownerName: user.name, claimerName: claimer.name })
			.from(listExtraWith)
			.innerJoin(listExtra, eq(listExtra.id, listExtraWith.extraId))
			.innerJoin(list, eq(list.id, listExtra.listId))
			.innerJoin(user, eq(user.id, list.ownerId))
			.innerJoin(claimer, eq(claimer.id, listExtra.claimerId))
			.where(and(eq(listExtraWith.userId, me.id), isNotNull(listExtra.status)))
	]);
	const ideas = [...ownIdeas.map((i) => ({ ...i, claimerName: null as string | null })), ...jointIdeas];
	const mineIds = new Set(ownClaims.map((c) => c.itemId));
	const claims = [
		...ownClaims.map((c) => ({ ...c, claimerId: me.id, claimerName: null as string | null })),
		// If I'm getting one myself too (it's wanted more than once), mine is the one to show.
		...joint.filter((j) => !mineIds.has(j.itemId))
	];
	if (!claims.length && !ideas.length) return [];

	const itemIds = claims.map((c) => c.itemId);
	const occasionIds = [...claims.map((c) => c.occasionId), ...ideas.map((i) => i.extra.occasionId)].filter((x): x is string => !!x);
	const ownerIds = [...new Set([...claims.map((c) => c.ownerId), ...ideas.map((i) => i.list.ownerId)])];

	const ideaIds = ideas.map((i) => i.extra.id);
	const [itemLists, images, links, occasions, revealedBy, budgets, withRows, ideaWithRows] = await Promise.all([
		itemIds.length
			? db
					.select({ itemId: itemList.itemId, list })
					.from(itemList)
					.innerJoin(list, eq(list.id, itemList.listId))
					.where(inArray(itemList.itemId, itemIds))
					.orderBy(asc(itemList.addedAt))
			: [],
		itemIds.length
			? db
					.select({ itemId: itemImage.itemId, key: itemImage.storageKey })
					.from(itemImage)
					.where(inArray(itemImage.itemId, itemIds))
					.orderBy(asc(itemImage.sortOrder), asc(itemImage.createdAt))
			: [],
		itemIds.length
			? db
					.select({ itemId: itemLink.itemId, url: itemLink.url })
					.from(itemLink)
					.where(inArray(itemLink.itemId, itemIds))
					.orderBy(asc(itemLink.sortOrder), asc(itemLink.createdAt))
			: [],
		occasionIds.length ? db.select().from(listOccasion).where(inArray(listOccasion.id, occasionIds)) : [],
		db
			.select({ ownerId: receivedFrom.ownerId, giverId: receivedFrom.giverId })
			.from(receivedFrom)
			.where(inArray(receivedFrom.ownerId, ownerIds)),
		db.select().from(giftBudget).where(eq(giftBudget.userId, me.id)),
		itemIds.length
			? db
					.select({ itemId: itemClaimWith.itemId, claimerId: itemClaimWith.claimerId, userId: user.id, name: user.name })
					.from(itemClaimWith)
					.innerJoin(user, eq(user.id, itemClaimWith.userId))
					.where(inArray(itemClaimWith.itemId, itemIds))
					.orderBy(asc(user.name))
			: [],
		ideaIds.length
			? db
					.select({ extraId: listExtraWith.extraId, userId: user.id, name: user.name })
					.from(listExtraWith)
					.innerJoin(user, eq(user.id, listExtraWith.userId))
					.where(inArray(listExtraWith.extraId, ideaIds))
					.orderBy(asc(user.name))
			: []
	]);

	// Which of the lists involved can I still open? (Shares get removed and links get reset.)
	const candidates = new Map<string, ListRow>();
	for (const r of itemLists) candidates.set(r.list.id, r.list);
	for (const i of ideas) candidates.set(i.list.id, i.list);
	const visible = new Set<string>();
	await Promise.all(
		[...candidates.values()].map(async (l) => {
			if (await hasStandingAccess(l, me)) visible.add(l.id);
		})
	);

	const occById = new Map(occasions.map((o) => [o.id, o]));
	const opened = new Set(occasions.filter((o) => o.openedAt).map((o) => o.id));
	// Who each owner has marked "received from" (a joint present is opened by any of its givers).
	const revealedFor = new Map<string, Set<string>>();
	for (const r of revealedBy) revealedFor.set(r.ownerId, (revealedFor.get(r.ownerId) ?? new Set()).add(r.giverId));
	const withFor = (itemId: string, claimerId: string) => withRows.filter((w) => w.itemId === itemId && w.claimerId === claimerId);
	const listsByItem = new Map<string, ListRow[]>();
	for (const r of itemLists) listsByItem.set(r.itemId, [...(listsByItem.get(r.itemId) ?? []), r.list]);
	const coverBy = new Map<string, string>();
	for (const i of images) if (!coverBy.has(i.itemId)) coverBy.set(i.itemId, i.key);
	const linkBy = new Map<string, string>();
	for (const l of links) if (!linkBy.has(l.itemId)) linkBy.set(l.itemId, l.url);

	const given = (ownerId: string, status: ClaimStatus, occasionId: string | null, claimerId = me.id, withIds: string[] = []) =>
		status === 'bought' &&
		revealedToOwner({ userId: claimerId, occasionId, withIds }, revealedFor.get(ownerId) ?? new Set(), opened);
	const occasionOf = (id: string | null) => {
		const o = id ? occById.get(id) : undefined;
		return o ? { id: o.id, name: o.name, date: o.occasionDate, listId: o.listId } : null;
	};
	const listInfo = (l: ListRow | undefined) => (l ? { id: l.id, title: l.title, date: l.eventDate } : null);

	const raw: RawPresent[] = [];
	for (const c of claims) {
		const occasion = occasionOf(c.occasionId);
		const lists = (listsByItem.get(c.itemId) ?? []).filter((l) => visible.has(l.id));
		// Prefer the occasion's own list, then one that isn't archived.
		const home =
			lists.find((l) => l.id === occasion?.listId) ?? lists.find((l) => !l.archivedAt) ?? lists[0];
		const url = linkBy.get(c.itemId);
		const isGroup = c.groupGift && c.price !== null;
		const co = withFor(c.itemId, c.claimerId);
		const by = c.claimerId === me.id ? null : c.claimerName;
		raw.push({
			kind: 'item',
			id: c.itemId,
			title: c.title,
			status: c.status,
			cost: by ? null : isGroup ? (c.amount ?? null) : c.price,
			currency: c.currency,
			group: isGroup && !by ? { mine: c.amount ?? '0.00', target: c.price! } : null,
			cover: coverBy.has(c.itemId) ? imageUrl(coverBy.get(c.itemId)!, 'thumb') : null,
			link: url ? { url, host: hostOf(url) } : null,
			listId: home?.id ?? null,
			given: given(
				c.ownerId,
				c.status,
				c.occasionId,
				c.claimerId,
				co.map((w) => w.userId)
			),
			with: [...(by ? [by] : []), ...co.filter((w) => w.userId !== me.id).map((w) => w.name)],
			by,
			ownerId: c.ownerId,
			ownerName: c.ownerName,
			occasion,
			list: listInfo(home)
		});
	}
	for (const { extra: x, list: l, ownerName, claimerName } of ideas) {
		const seen = visible.has(l.id);
		const co = ideaWithRows.filter((w) => w.extraId === x.id);
		const by = x.claimerId === me.id ? null : claimerName;
		// A price noted by whoever added it is theirs alone, so it only counts when that's me (and I'm the one getting it).
		const priced = !by && x.userId === me.id && x.price !== null;
		raw.push({
			kind: 'idea',
			id: x.id,
			title: x.title,
			status: x.status!,
			cost: priced ? x.price : null,
			currency: priced && x.currency ? x.currency : toCurrency(null),
			group: null,
			cover: null,
			link: null,
			listId: seen ? l.id : null,
			given: given(
				l.ownerId,
				x.status!,
				x.occasionId,
				x.claimerId!,
				co.map((w) => w.userId)
			),
			with: [...(by ? [by] : []), ...co.filter((w) => w.userId !== me.id).map((w) => w.name)],
			by,
			ownerId: l.ownerId,
			ownerName,
			occasion: occasionOf(x.occasionId),
			list: seen ? listInfo(l) : null
		});
	}

	const budgetBy = new Map(budgets.map((b) => [b.recipientId, { amount: b.amount, currency: b.currency }]));
	return groupPresents(raw, budgetBy, isoDay(new Date()));
}

export const givingActions = {
	/** Set (or clear, when empty) how much you mean to spend on someone. */
	setBudget: async ({ locals, request }: RequestEvent) => {
		const me = locals.user!;
		const fd = await request.formData();
		const recipientId = String(fd.get('recipientId') ?? '');
		const raw = String(fd.get('amount') ?? '').trim();
		const people = await loadGiving(me);
		if (!people.some((p) => p.id === recipientId)) {
			return fail(400, { budgetError: { recipientId, message: "You're not getting anything for them yet." } });
		}
		if (!raw) {
			await db.delete(giftBudget).where(and(eq(giftBudget.userId, me.id), eq(giftBudget.recipientId, recipientId)));
			return { budgetSet: recipientId };
		}
		const amount = normalisePrice(raw);
		if (!amount || toCents(amount) <= 0) {
			return fail(400, { budgetError: { recipientId, message: 'Enter an amount, like 50.' } });
		}
		const currency = toCurrency(fd.get('currency'), me.currency);
		await db
			.insert(giftBudget)
			.values({ userId: me.id, recipientId, amount, currency })
			.onDuplicateKeyUpdate({ set: { amount, currency } });
		return { budgetSet: recipientId };
	}
};
