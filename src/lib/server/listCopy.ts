import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { db } from './db';
import { item, itemImage, itemLink, itemList, list, listOccasion } from './db/schema';
import { newId } from './ids';
import { copyObject } from './storage';
import { allReceived } from './gifts';
import { syncEventDate } from './occasions';
import { imageUrl } from '#lib/images';

/**
 * "Start a new list from this one": a fresh list with copies of the items you pick (by default,
 * the ones you haven't been given), its occasions moved on to their next dates.
 *
 * Items are copied, not shared with the old list: reservations belong to an item, so reusing it
 * would carry last year's "reserved" over to the new list.
 */

/** Move a date on a year at a time until it's today or later. */
export function nextYearly(date: string, today: string): string {
	let [y, m, d] = date.split('-').map(Number);
	const fmt = (yy: number) => {
		const leap = (yy % 4 === 0 && yy % 100 !== 0) || yy % 400 === 0;
		const day = m === 2 && d === 29 && !leap ? 28 : d;
		return `${yy}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
	};
	while (fmt(y) < today) y++;
	return fmt(y);
}

/** "Christmas 2026" → "Christmas 2027". Titles without a year stay as they are. */
export function nextTitle(title: string, years = 1): string {
	return title.replace(/\b(20\d\d)\b/, (y) => String(Number(y) + years));
}

/** One of the owner's lists to start from: not a Secret Santa list. */
async function sourceList(ownerId: string, fromId: string) {
	const [l] = await db
		.select()
		.from(list)
		.where(and(eq(list.id, fromId), eq(list.ownerId, ownerId), isNull(list.santaId)))
		.limit(1);
	return l ?? null;
}

/** What the new-list form shows: suggested settings, and the old list's items to pick from. */
export async function copyPlan(ownerId: string, fromId: string, today: string) {
	const l = await sourceList(ownerId, fromId);
	if (!l) return null;
	const [rows, occasions, { fromLists }] = await Promise.all([
		db
			.select({ id: item.id, title: item.title })
			.from(itemList)
			.innerJoin(item, eq(item.id, itemList.itemId))
			.where(and(eq(itemList.listId, l.id), isNull(item.archivedAt)))
			.orderBy(asc(itemList.sortOrder), asc(itemList.addedAt)),
		db.select().from(listOccasion).where(eq(listOccasion.listId, l.id)).orderBy(asc(listOccasion.occasionDate)),
		// Only what the owner has already been shown: never who reserved what.
		allReceived(ownerId)
	]);
	const received = new Set(fromLists.map((g) => g.itemId));
	const covers = rows.length
		? await db
				.select({ itemId: itemImage.itemId, key: itemImage.storageKey })
				.from(itemImage)
				.where(inArray(itemImage.itemId, rows.map((r) => r.id)))
				.orderBy(asc(itemImage.sortOrder))
		: [];
	const coverBy = new Map<string, string>();
	for (const c of covers) if (!coverBy.has(c.itemId)) coverBy.set(c.itemId, imageUrl(c.key, 'thumb'));

	const yearsOn = l.eventDate ? Number(nextYearly(l.eventDate, today).slice(0, 4)) - Number(l.eventDate.slice(0, 4)) : 1;
	return {
		from: { id: l.id, title: l.title },
		values: {
			title: nextTitle(l.title, Math.max(1, yearsOn)),
			description: l.description ?? '',
			eventDate: l.eventDate ? nextYearly(l.eventDate, today) : '',
			visibility: l.visibility
		},
		occasions: occasions.map((o) => ({ name: o.name, date: nextYearly(o.occasionDate, today) })),
		items: rows.map((r) => ({ id: r.id, title: r.title, cover: coverBy.get(r.id) ?? null, received: received.has(r.id) }))
	};
}

/**
 * Make the new list: its settings, the old list's occasions on their next dates, and copies of the
 * chosen items (links and pictures too). Returns the new list's id, or null if `fromId` isn't theirs.
 */
export async function createListFrom(
	ownerId: string,
	fromId: string,
	input: { title: string; description: string | null; eventDate: string | null; visibility: 'public' | 'private' },
	itemIds: string[],
	today: string
): Promise<string | null> {
	const l = await sourceList(ownerId, fromId);
	if (!l) return null;
	// Only items that really are on the old list.
	const chosen = itemIds.length
		? await db
				.select({ item, sortOrder: itemList.sortOrder })
				.from(itemList)
				.innerJoin(item, eq(item.id, itemList.itemId))
				.where(and(eq(itemList.listId, l.id), inArray(item.id, itemIds), isNull(item.archivedAt)))
				.orderBy(asc(itemList.sortOrder), asc(itemList.addedAt))
		: [];
	const [links, images, occasions] = await Promise.all([
		chosen.length ? db.select().from(itemLink).where(inArray(itemLink.itemId, chosen.map((c) => c.item.id))) : [],
		chosen.length ? db.select().from(itemImage).where(inArray(itemImage.itemId, chosen.map((c) => c.item.id))) : [],
		db.select().from(listOccasion).where(eq(listOccasion.listId, l.id))
	]);

	// Copy the picture files first, outside the transaction.
	const newItemId = new Map(chosen.map((c) => [c.item.id, newId()]));
	const newLinkId = new Map(links.map((k) => [k.id, newId()]));
	const imageRows: (typeof itemImage.$inferInsert)[] = [];
	for (const img of images) {
		const id = newId();
		const key = `items/${newItemId.get(img.itemId)}/${id}`;
		try {
			await copyObject(`${img.storageKey}-large.webp`, `${key}-large.webp`);
			await copyObject(`${img.storageKey}-thumb.webp`, `${key}-thumb.webp`);
		} catch {
			continue; // A missing file shouldn't stop the list: that item just starts without this picture.
		}
		imageRows.push({
			...img,
			id,
			itemId: newItemId.get(img.itemId)!,
			linkId: img.linkId ? (newLinkId.get(img.linkId) ?? null) : null,
			storageKey: key,
			createdAt: new Date()
		});
	}

	const id = newId();
	await db.transaction(async (tx) => {
		await tx.insert(list).values({ id, ownerId, ...input });
		if (occasions.length) {
			await tx
				.insert(listOccasion)
				.values(occasions.map((o) => ({ id: newId(), listId: id, name: o.name, occasionDate: nextYearly(o.occasionDate, today) })));
		}
		if (chosen.length) {
			await tx.insert(item).values(
				chosen.map(({ item: it }) => ({
					id: newItemId.get(it.id)!,
					ownerId,
					title: it.title,
					notes: it.notes,
					price: it.price,
					currency: it.currency,
					mostWanted: it.mostWanted,
					quantity: it.quantity,
					groupGift: it.groupGift
				}))
			);
			await tx.insert(itemList).values(chosen.map((c, i) => ({ listId: id, itemId: newItemId.get(c.item.id)!, sortOrder: i + 1 })));
		}
		if (links.length) {
			// Fresh price watching: the new copy starts with no history.
			await tx.insert(itemLink).values(
				links.map((k) => ({ id: newLinkId.get(k.id)!, itemId: newItemId.get(k.itemId)!, url: k.url, label: k.label, sortOrder: k.sortOrder }))
			);
		}
		if (imageRows.length) await tx.insert(itemImage).values(imageRows);
	});
	if (occasions.length) await syncEventDate(id);
	return id;
}
