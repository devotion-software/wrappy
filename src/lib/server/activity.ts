import { and, desc, eq, gte, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';
import { db } from './db';
import { activitySeen, friendGroup, item, itemList, list, listShare, listViewer, santa, santaMember, santaMessage, user } from './db/schema';

/**
 * What's new: things that happened recently that you'd want to know about. Worked out from what's
 * already stored rather than kept as a log, so it always follows the current access rules: lose
 * access to a list and its news goes too.
 *
 * Never anything about reservations. Owners can't see those, and a feed is no exception: there's
 * no "someone reserved" news here for anyone, even guests who could see it on the list.
 */

export const FEED_DAYS = 30;
const DAY = 86_400_000;

export type Activity =
	| { kind: 'shared'; at: Date; listId: string; listTitle: string; ownerName: string; groupName: string | null }
	| { kind: 'items'; at: Date; listId: string; listTitle: string; ownerName: string; titles: string[]; count: number }
	| { kind: 'opened'; at: Date; listId: string; listTitle: string; names: string[]; count: number }
	| { kind: 'drawn'; at: Date; santaId: string; santaName: string }
	| { kind: 'message'; at: Date; santaId: string; santaName: string; from: string | null; count: number; preview: string };

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

/** Everything in the last FEED_DAYS days (or since `since`, if later), newest first. */
export async function activityFor(me: { id: string; email: string }, now = new Date(), since?: Date): Promise<Activity[]> {
	const horizon = new Date(now.getTime() - FEED_DAYS * DAY);
	const from = since && since > horizon ? since : horizon;
	const [fromLists, opened, drawn, messages] = await Promise.all([
		othersLists(me, from),
		openedMine(me.id, from),
		drawsFor(me.id, from),
		messagesFor(me.id, from)
	]);
	return [...fromLists, ...opened, ...drawn, ...messages].sort((a, b) => b.at.getTime() - a.at.getTime());
}

/**
 * Other people's lists I can see (the Friends' lists rule): being shared one, and items added to
 * one since I could first see it.
 */
async function othersLists(me: { id: string; email: string }, from: Date): Promise<Activity[]> {
	const rows = await db
		.select({
			listId: list.id,
			listTitle: list.title,
			ownerName: user.name,
			sharedAt: listShare.createdAt,
			groupName: friendGroup.name,
			firstViewedAt: listViewer.firstViewedAt
		})
		.from(list)
		.innerJoin(user, eq(user.id, list.ownerId))
		.leftJoin(listShare, and(eq(listShare.listId, list.id), or(eq(listShare.userId, me.id), eq(listShare.email, me.email.toLowerCase()))))
		.leftJoin(friendGroup, eq(friendGroup.id, listShare.groupId))
		.leftJoin(listViewer, and(eq(listViewer.listId, list.id), eq(listViewer.userId, me.id)))
		.where(
			and(
				ne(list.ownerId, me.id),
				isNull(list.santaId),
				isNull(list.archivedAt),
				or(
					sql`${listShare.id} is not null`,
					and(sql`${listViewer.userId} is not null`, or(eq(list.visibility, 'public'), and(eq(listViewer.viaLink, true), sql`${list.shareToken} is not null`)))
				)
			)
		);
	if (!rows.length) return [];

	const out: Activity[] = [];
	const lists = new Map<string, (typeof rows)[number] & { since: Date }>();
	for (const r of rows) {
		const starts = [r.sharedAt, r.firstViewedAt].filter((d): d is Date => !!d);
		const since = new Date(Math.min(...starts.map((d) => d.getTime())));
		const prev = lists.get(r.listId);
		if (!prev || since < prev.since) lists.set(r.listId, { ...r, since });
		if (r.sharedAt && r.sharedAt >= from) {
			out.push({ kind: 'shared', at: r.sharedAt, listId: r.listId, listTitle: r.listTitle, ownerName: r.ownerName, groupName: r.groupName });
		}
	}

	const added = await db
		.select({ listId: itemList.listId, addedAt: itemList.addedAt, title: item.title })
		.from(itemList)
		.innerJoin(item, eq(item.id, itemList.itemId))
		.where(and(inArray(itemList.listId, [...lists.keys()]), gte(itemList.addedAt, from), isNull(item.archivedAt)))
		.orderBy(desc(itemList.addedAt));
	// One entry per list per day: "Ann added Kite, Scarf and 2 more".
	const groups = new Map<string, Extract<Activity, { kind: 'items' }>>();
	for (const a of added) {
		const l = lists.get(a.listId)!;
		// Not the items that were already there when I first saw it.
		if (a.addedAt <= l.since) continue;
		const key = `${a.listId}|${dayOf(a.addedAt)}`;
		const g = groups.get(key);
		if (g) {
			g.count++;
			if (g.titles.length < 3) g.titles.push(a.title);
		} else {
			groups.set(key, { kind: 'items', at: a.addedAt, listId: a.listId, listTitle: l.listTitle, ownerName: l.ownerName, titles: [a.title], count: 1 });
		}
	}
	return [...out, ...groups.values()];
}

/** People opening my lists for the first time (the list page already shows who has). */
async function openedMine(meId: string, from: Date): Promise<Activity[]> {
	const rows = await db
		.select({ listId: list.id, listTitle: list.title, name: user.name, at: listViewer.firstViewedAt })
		.from(listViewer)
		.innerJoin(list, eq(list.id, listViewer.listId))
		.innerJoin(user, eq(user.id, listViewer.userId))
		.where(and(eq(list.ownerId, meId), ne(listViewer.userId, meId), isNull(list.santaId), gte(listViewer.firstViewedAt, from)))
		.orderBy(desc(listViewer.firstViewedAt));
	const groups = new Map<string, Extract<Activity, { kind: 'opened' }>>();
	for (const r of rows) {
		const key = `${r.listId}|${dayOf(r.at)}`;
		const g = groups.get(key);
		if (g) {
			g.count++;
			if (g.names.length < 2) g.names.push(r.name);
		} else groups.set(key, { kind: 'opened', at: r.at, listId: r.listId, listTitle: r.listTitle, names: [r.name], count: 1 });
	}
	return [...groups.values()];
}

/** Names drawn in a Secret Santa I'm in. */
async function drawsFor(meId: string, from: Date): Promise<Activity[]> {
	const rows = await db
		.select({ santaId: santa.id, santaName: santa.name, at: santa.drawnAt })
		.from(santaMember)
		.innerJoin(santa, eq(santa.id, santaMember.santaId))
		.where(and(eq(santaMember.userId, meId), eq(santa.status, 'drawn'), gte(santa.drawnAt, from)));
	return rows.map((r) => ({ kind: 'drawn' as const, at: r.at!, santaId: r.santaId, santaName: r.santaName }));
}

/**
 * Secret Santa notes to me. From my Santa they stay anonymous ("Your Secret Santa"); from the
 * person I'm buying for, they're named (I already know who that is). Only threads that still
 * stand: after a redraw, old notes don't come back.
 */
async function messagesFor(meId: string, from: Date): Promise<Activity[]> {
	const recipient = alias(user, 'recipient');
	const rows = await db
		.select({
			santaId: santa.id,
			santaName: santa.name,
			fromGiver: santaMessage.fromGiver,
			recipientName: recipient.name,
			body: santaMessage.body,
			at: santaMessage.createdAt
		})
		.from(santaMessage)
		.innerJoin(santa, eq(santa.id, santaMessage.santaId))
		.innerJoin(recipient, eq(recipient.id, santaMessage.recipientId))
		.innerJoin(
			santaMember,
			and(
				eq(santaMember.santaId, santaMessage.santaId),
				eq(santaMember.userId, santaMessage.giverId),
				eq(santaMember.assignedToId, santaMessage.recipientId)
			)
		)
		.where(
			and(
				eq(santa.status, 'drawn'),
				gte(santaMessage.createdAt, from),
				or(
					and(eq(santaMessage.recipientId, meId), eq(santaMessage.fromGiver, true)),
					and(eq(santaMessage.giverId, meId), eq(santaMessage.fromGiver, false))
				)
			)
		)
		.orderBy(desc(santaMessage.createdAt));
	const groups = new Map<string, Extract<Activity, { kind: 'message' }>>();
	for (const r of rows) {
		const key = `${r.santaId}|${r.fromGiver}|${dayOf(r.at)}`;
		const g = groups.get(key);
		if (g) g.count++;
		else
			groups.set(key, {
				kind: 'message',
				at: r.at,
				santaId: r.santaId,
				santaName: r.santaName,
				from: r.fromGiver ? null : r.recipientName,
				count: 1,
				preview: r.body.length > 120 ? `${r.body.slice(0, 117).trimEnd()}…` : r.body
			});
	}
	return [...groups.values()];
}

export async function lastSeen(userId: string): Promise<Date | null> {
	const [r] = await db.select({ at: activitySeen.seenAt }).from(activitySeen).where(eq(activitySeen.userId, userId)).limit(1);
	return r?.at ?? null;
}

/**
 * The database's clock. News is stamped by the database (`created_at` and the like default to its
 * NOW), so "when you last looked" has to come from the same clock: stamped by the app instead, a
 * database clock a little behind would make something added just after you looked seem older.
 */
export async function dbNow(): Promise<Date> {
	const [r] = await db.select({ now: sql<string>`NOW(3)`.mapWith(activitySeen.seenAt) }).from(sql`DUAL`);
	return r.now;
}

export async function markSeen(userId: string, at?: Date): Promise<void> {
	if (!at) at = await dbNow();
	await db.insert(activitySeen).values({ userId, seenAt: at }).onDuplicateKeyUpdate({ set: { seenAt: at } });
}

/** How many entries are new since you last looked, for the header badge. */
export async function newActivityCount(me: { id: string; email: string }, now = new Date()): Promise<number> {
	const seen = await lastSeen(me.id);
	const since = seen ? new Date(seen.getTime() + 1) : undefined;
	return (await activityFor(me, now, since)).length;
}
