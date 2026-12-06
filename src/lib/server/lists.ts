import { and, asc, desc, eq, inArray, isNull, max, ne, or, sql } from 'drizzle-orm';
import { db } from './db';
import {
	item,
	itemClaim,
	itemClaimWith,
	itemImage,
	itemLink,
	itemList,
	itemSuggestion,
	list,
	listShare,
	listViewer,
	receivedFrom,
	user
} from './db/schema';
import { santaGiftClaims, usersWhoCanSee, type ListRow } from './access';
import { summariseClaims, type ItemClaims } from './claimView';
import { imageUrl } from '#lib/images';
import { openedOccasions } from './occasions';

export interface ListItemView {
	id: string;
	title: string;
	notes: string | null;
	price: string | null;
	currency: string;
	mostWanted: boolean;
	cover: string | null;
	imageCount: number;
	link: { url: string; host: string } | null;
	linkCount: number;
	claims: ItemClaims;
	suggestion: { name: string; forViewer: boolean } | null;
}

export function hostOf(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, '');
	} catch {
		return url;
	}
}

/** Items on a list, with claims passed through viewClaim (owner never sees unrevealed claims). */
export async function loadListItems(l: ListRow, viewerId: string | null): Promise<ListItemView[]> {
	const rows = await db
		.select({ item, sortOrder: itemList.sortOrder })
		.from(itemList)
		.innerJoin(item, eq(item.id, itemList.itemId))
		.where(and(eq(itemList.listId, l.id), isNull(item.archivedAt)))
		.orderBy(asc(itemList.sortOrder), asc(itemList.addedAt));
	const ids = rows.map((r) => r.item.id);
	if (!ids.length) return [];

	const [images, links, claimRows, withRows, suggestions, revealed] = await Promise.all([
		db
			.select({ itemId: itemImage.itemId, key: itemImage.storageKey })
			.from(itemImage)
			.where(inArray(itemImage.itemId, ids))
			.orderBy(asc(itemImage.sortOrder), asc(itemImage.createdAt)),
		db
			.select({ itemId: itemLink.itemId, url: itemLink.url })
			.from(itemLink)
			.where(inArray(itemLink.itemId, ids))
			.orderBy(asc(itemLink.sortOrder), asc(itemLink.createdAt)),
		db
			.select({
				itemId: itemClaim.itemId,
				userId: itemClaim.userId,
				status: itemClaim.status,
				amount: itemClaim.amount,
				occasionId: itemClaim.occasionId,
				name: user.name
			})
			.from(itemClaim)
			.innerJoin(user, eq(user.id, itemClaim.userId))
			.where(inArray(itemClaim.itemId, ids)),
		db
			.select({ itemId: itemClaimWith.itemId, claimerId: itemClaimWith.claimerId, id: user.id, name: user.name })
			.from(itemClaimWith)
			.innerJoin(user, eq(user.id, itemClaimWith.userId))
			.where(inArray(itemClaimWith.itemId, ids))
			.orderBy(asc(user.name)),
		db
			.select({ itemId: itemSuggestion.itemId, userId: itemSuggestion.userId, name: user.name })
			.from(itemSuggestion)
			.innerJoin(user, eq(user.id, itemSuggestion.userId))
			.where(inArray(itemSuggestion.itemId, ids)),
		viewerId === l.ownerId
			? db.select({ giverId: receivedFrom.giverId }).from(receivedFrom).where(eq(receivedFrom.ownerId, l.ownerId))
			: Promise.resolve([] as { giverId: string }[])
	]);

	const withBy = group(withRows, (w) => `${w.itemId}:${w.claimerId}`);
	const claims = claimRows.map((c) => ({
		...c,
		with: (withBy.get(`${c.itemId}:${c.userId}`) ?? []).map((w) => ({ id: w.id, name: w.name }))
	}));
	const revealedSet = new Set(revealed.map((r) => r.giverId));
	const isOwner = viewerId === l.ownerId;
	const opened = isOwner ? await openedOccasions(claims.map((c) => c.occasionId)) : new Set<string>();
	const [canSee, santaGifts] = isOwner
		? // The owner never sees their Secret Santa's claims, even after "received from": it would name their Santa.
			[new Set<string>(), await santaGiftClaims(l.ownerId, claims)]
		: await Promise.all([
				usersWhoCanSee(l, [...claims.map((c) => c.userId), ...withRows.map((w) => w.id)]),
				// On the Santa list itself only the owner and their Santa can look, so nothing to hide there.
				l.santaId ? Promise.resolve(new Set<string>()) : santaGiftClaims(l.ownerId, claims)
			]);

	const imgBy = group(images, (i) => i.itemId);
	const linkBy = group(links, (i) => i.itemId);
	const claimBy = group(
		isOwner ? claims.filter((c) => !santaGifts.has(`${c.itemId}:${c.userId}`)) : claims,
		(c) => c.itemId
	);
	const suggBy = new Map(suggestions.map((s) => [s.itemId, s]));

	return rows.map(({ item: it }) => {
		const imgs = imgBy.get(it.id) ?? [];
		const lks = linkBy.get(it.id) ?? [];
		const s = suggBy.get(it.id);
		return {
			id: it.id,
			title: it.title,
			notes: it.notes,
			price: it.price,
			currency: it.currency,
			mostWanted: it.mostWanted,
			cover: imgs[0] ? imageUrl(imgs[0].key, 'thumb') : null,
			imageCount: imgs.length,
			link: lks[0] ? { url: lks[0].url, host: hostOf(lks[0].url) } : null,
			linkCount: lks.length,
			claims: summariseClaims(claimBy.get(it.id) ?? [], it, isOwner, (c) => ({
				viewerId,
				ownerId: l.ownerId,
				revealedGiverIds: revealedSet,
				openedOccasionIds: opened,
				claimerCanSeeList: canSee.has(c.userId) && !santaGifts.has(`${it.id}:${c.userId}`),
				withCanSee: canSee
			})),
			suggestion: s ? { name: s.name, forViewer: s.userId === viewerId } : null
		};
	});
}

function group<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
	const m = new Map<string, T[]>();
	for (const r of rows) {
		const k = key(r);
		const arr = m.get(k);
		if (arr) arr.push(r);
		else m.set(k, [r]);
	}
	return m;
}

export interface ListCard {
	id: string;
	title: string;
	eventDate: string | null;
	visibility: 'public' | 'private';
	santaId: string | null;
	count: number;
	preview: string[];
	sharedWith: number;
	ownerName?: string;
	archived?: boolean;
}

async function cardsFor(lists: { id: string }[]): Promise<Map<string, { count: number; preview: string[] }>> {
	const ids = lists.map((l) => l.id);
	const out = new Map<string, { count: number; preview: string[] }>();
	if (!ids.length) return out;
	const rows = await db
		.select({ listId: itemList.listId, title: item.title })
		.from(itemList)
		.innerJoin(item, eq(item.id, itemList.itemId))
		.where(and(inArray(itemList.listId, ids), isNull(item.archivedAt)))
		.orderBy(asc(itemList.sortOrder), asc(itemList.addedAt));
	for (const r of rows) {
		const e = out.get(r.listId) ?? { count: 0, preview: [] };
		e.count++;
		if (e.preview.length < 3) e.preview.push(r.title);
		out.set(r.listId, e);
	}
	return out;
}

export async function myLists(userId: string): Promise<ListCard[]> {
	const lists = await db.select().from(list).where(eq(list.ownerId, userId)).orderBy(desc(list.updatedAt));
	const ids = lists.map((l) => l.id);
	const [cards, shares, linkViewers] = await Promise.all([
		cardsFor(lists),
		ids.length
			? db
					.select({ listId: listShare.listId, n: sql<number>`count(*)` })
					.from(listShare)
					.where(inArray(listShare.listId, ids))
					.groupBy(listShare.listId)
			: [],
		ids.length
			? db
					.select({ listId: listViewer.listId, n: sql<number>`count(*)` })
					.from(listViewer)
					.where(and(inArray(listViewer.listId, ids), eq(listViewer.viaLink, true)))
					.groupBy(listViewer.listId)
			: []
	]);
	const shareN = new Map(shares.map((s) => [s.listId, Number(s.n)]));
	const linkN = new Map(linkViewers.map((s) => [s.listId, Number(s.n)]));
	return lists.map((l) => ({
		id: l.id,
		title: l.title,
		eventDate: l.eventDate,
		visibility: l.visibility,
		santaId: l.santaId,
		count: cards.get(l.id)?.count ?? 0,
		preview: cards.get(l.id)?.preview ?? [],
		sharedWith: (shareN.get(l.id) ?? 0) + (l.shareToken ? (linkN.get(l.id) ?? 0) : 0),
		archived: !!l.archivedAt
	}));
}

/**
 * Other people's lists I've been invited to or have opened (and can still see).
 * Excludes Secret Santa lists and lists their owner has archived.
 */
export async function friendsLists(userId: string, email: string): Promise<ListCard[]> {
	const rows = await db
		.selectDistinct({ list, ownerName: user.name })
		.from(list)
		.innerJoin(user, eq(user.id, list.ownerId))
		.leftJoin(listShare, and(eq(listShare.listId, list.id), or(eq(listShare.userId, userId), eq(listShare.email, email.toLowerCase()))))
		.leftJoin(listViewer, and(eq(listViewer.listId, list.id), eq(listViewer.userId, userId)))
		.where(
			and(
				ne(list.ownerId, userId),
				isNull(list.santaId),
				isNull(list.archivedAt),
				or(
					sql`${listShare.id} is not null`,
					and(sql`${listViewer.userId} is not null`, or(eq(list.visibility, 'public'), and(eq(listViewer.viaLink, true), sql`${list.shareToken} is not null`)))
				)
			)
		)
		.orderBy(desc(list.updatedAt));
	const cards = await cardsFor(rows.map((r) => r.list));
	return rows.map(({ list: l, ownerName }) => ({
		id: l.id,
		title: l.title,
		eventDate: l.eventDate,
		visibility: l.visibility,
		santaId: null,
		count: cards.get(l.id)?.count ?? 0,
		preview: cards.get(l.id)?.preview ?? [],
		sharedWith: 0,
		ownerName
	}));
}

export async function publicListsOf(ownerId: string): Promise<ListCard[]> {
	const lists = await db
		.select()
		.from(list)
		.where(and(eq(list.ownerId, ownerId), eq(list.visibility, 'public'), isNull(list.santaId), isNull(list.archivedAt)))
		.orderBy(desc(list.updatedAt));
	const cards = await cardsFor(lists);
	return lists.map((l) => ({
		id: l.id,
		title: l.title,
		eventDate: l.eventDate,
		visibility: l.visibility,
		santaId: null,
		count: cards.get(l.id)?.count ?? 0,
		preview: cards.get(l.id)?.preview ?? [],
		sharedWith: 0
	}));
}

/**
 * `ownerId`'s private lists that `viewer` can see: invited by email, or opened through a share
 * link that still works. Same rule as friendsLists, for one owner's profile page. Secret Santa
 * and archived lists are left out.
 */
export async function privateListsSharedWith(ownerId: string, viewer: { id: string; email: string }): Promise<ListCard[]> {
	if (ownerId === viewer.id) return [];
	const rows = await db
		.selectDistinct({ list })
		.from(list)
		.leftJoin(listShare, and(eq(listShare.listId, list.id), or(eq(listShare.userId, viewer.id), eq(listShare.email, viewer.email.toLowerCase()))))
		.leftJoin(listViewer, and(eq(listViewer.listId, list.id), eq(listViewer.userId, viewer.id)))
		.where(
			and(
				eq(list.ownerId, ownerId),
				eq(list.visibility, 'private'),
				isNull(list.santaId),
				isNull(list.archivedAt),
				or(sql`${listShare.id} is not null`, and(eq(listViewer.viaLink, true), sql`${list.shareToken} is not null`))
			)
		)
		.orderBy(desc(list.updatedAt));
	const cards = await cardsFor(rows.map((r) => r.list));
	return rows.map(({ list: l }) => ({
		id: l.id,
		title: l.title,
		eventDate: l.eventDate,
		visibility: l.visibility,
		santaId: null,
		count: cards.get(l.id)?.count ?? 0,
		preview: cards.get(l.id)?.preview ?? [],
		sharedWith: 0
	}));
}

/** Append an item to the end of a list (no-op if it's already there). */
export async function addItemToList(listId: string, itemId: string) {
	const [{ m }] = await db
		.select({ m: max(itemList.sortOrder) })
		.from(itemList)
		.where(eq(itemList.listId, listId));
	await db
		.insert(itemList)
		.values({ listId, itemId, sortOrder: (m ?? 0) + 1 })
		.onDuplicateKeyUpdate({ set: { listId: sql`${itemList.listId}` } });
}

/**
 * People the owner could plausibly have received presents from / suggest as buyers:
 * anyone invited to or who has opened one of their lists, plus fellow Secret Santa members.
 */
export async function knownPeople(ownerId: string): Promise<{ id: string; name: string }[]> {
	const result = await db.execute(sql`
		select distinct u.id, u.name from ${user} u
		where u.id <> ${ownerId} and u.name <> '' and (
			u.id in (select ls.user_id from list_share ls join list l on l.id = ls.list_id where l.owner_id = ${ownerId})
			or u.id in (select lv.user_id from list_viewer lv join list l on l.id = lv.list_id where l.owner_id = ${ownerId})
			or u.id in (select sm2.user_id from santa_member sm1 join santa_member sm2 on sm2.santa_id = sm1.santa_id where sm1.user_id = ${ownerId})
		)
		order by u.name`);
	const rows = (result as unknown as [{ id: string; name: string }[]])[0];
	return rows.map((r) => ({ id: r.id, name: r.name }));
}
