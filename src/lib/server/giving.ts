import { fail, type RequestEvent } from '@sveltejs/kit';
import { and, asc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { db } from './db';
import { giftBudget, item, itemClaim, itemImage, itemLink, itemList, list, listExtra, listOccasion, receivedFrom, user } from './db/schema';
import { hasStandingAccess, type ListRow } from './access';
import { fromCents, revealedToOwner, toCents, type ClaimStatus } from './claimView';
import { hostOf } from './lists';
import { normalisePrice } from './linkMeta';
import { isoDay } from './reminders';
import { imageUrl } from '#lib/images';
import { toCurrency } from '#lib/format';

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
	/** What it costs the viewer: the item's price, or their share of a group gift. Ideas have none. */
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
	const [claims, ideas] = await Promise.all([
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
			.where(and(eq(listExtra.claimerId, me.id), isNotNull(listExtra.status)))
	]);
	if (!claims.length && !ideas.length) return [];

	const itemIds = claims.map((c) => c.itemId);
	const occasionIds = [...claims.map((c) => c.occasionId), ...ideas.map((i) => i.extra.occasionId)].filter((x): x is string => !!x);
	const ownerIds = [...new Set([...claims.map((c) => c.ownerId), ...ideas.map((i) => i.list.ownerId)])];

	const [itemLists, images, links, occasions, revealedBy, budgets] = await Promise.all([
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
			.select({ ownerId: receivedFrom.ownerId })
			.from(receivedFrom)
			.where(and(eq(receivedFrom.giverId, me.id), inArray(receivedFrom.ownerId, ownerIds))),
		db.select().from(giftBudget).where(eq(giftBudget.userId, me.id))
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
	const revealedOwners = new Set(revealedBy.map((r) => r.ownerId));
	const listsByItem = new Map<string, ListRow[]>();
	for (const r of itemLists) listsByItem.set(r.itemId, [...(listsByItem.get(r.itemId) ?? []), r.list]);
	const coverBy = new Map<string, string>();
	for (const i of images) if (!coverBy.has(i.itemId)) coverBy.set(i.itemId, i.key);
	const linkBy = new Map<string, string>();
	for (const l of links) if (!linkBy.has(l.itemId)) linkBy.set(l.itemId, l.url);

	const given = (ownerId: string, status: ClaimStatus, occasionId: string | null) =>
		status === 'bought' && revealedToOwner({ userId: me.id, occasionId }, revealedOwners.has(ownerId) ? new Set([me.id]) : new Set(), opened);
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
		raw.push({
			kind: 'item',
			id: c.itemId,
			title: c.title,
			status: c.status,
			cost: isGroup ? (c.amount ?? null) : c.price,
			currency: c.currency,
			group: isGroup ? { mine: c.amount ?? '0.00', target: c.price! } : null,
			cover: coverBy.has(c.itemId) ? imageUrl(coverBy.get(c.itemId)!, 'thumb') : null,
			link: url ? { url, host: hostOf(url) } : null,
			listId: home?.id ?? null,
			given: given(c.ownerId, c.status, c.occasionId),
			ownerId: c.ownerId,
			ownerName: c.ownerName,
			occasion,
			list: listInfo(home)
		});
	}
	for (const { extra: x, list: l, ownerName } of ideas) {
		const seen = visible.has(l.id);
		raw.push({
			kind: 'idea',
			id: x.id,
			title: x.title,
			status: x.status!,
			cost: null,
			currency: toCurrency(null),
			group: null,
			cover: null,
			link: null,
			listId: seen ? l.id : null,
			given: given(l.ownerId, x.status!, x.occasionId),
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
