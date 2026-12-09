import { and, asc, eq, inArray, isNull, like, ne, or, sql } from 'drizzle-orm';
import { db } from './db';
import { friend, list, user } from './db/schema';

/**
 * Friends are one-way, like contacts: adding someone saves them for you without asking them.
 * They can see who has added them on their Friends page, and add them back if they like.
 * Only names and usernames come back, never email addresses.
 */
export type Friend = { id: string; name: string; username: string | null };

export async function addFriend(userId: string, friendId: string): Promise<void> {
	if (userId === friendId) return;
	await db.insert(friend).ignore().values({ userId, friendId });
}

export async function removeFriend(userId: string, friendId: string): Promise<void> {
	await db.delete(friend).where(and(eq(friend.userId, userId), eq(friend.friendId, friendId)));
}

/** My friends, by name. */
export async function myFriends(userId: string): Promise<Friend[]> {
	return db
		.select({ id: user.id, name: user.name, username: user.username })
		.from(friend)
		.innerJoin(user, eq(user.id, friend.friendId))
		.where(eq(friend.userId, userId))
		.orderBy(asc(user.name), asc(user.id));
}

/** People who have added me as a friend, by name, and whether I've added them back. */
export async function friendsOf(userId: string): Promise<(Friend & { isFriend: boolean })[]> {
	const rows = await db
		.select({ id: user.id, name: user.name, username: user.username })
		.from(friend)
		.innerJoin(user, eq(user.id, friend.userId))
		.where(eq(friend.friendId, userId))
		.orderBy(asc(user.name), asc(user.id));
	const mine = await friendIdsAmong(
		userId,
		rows.map((r) => r.id)
	);
	return rows.map((r) => ({ ...r, isFriend: mine.has(r.id) }));
}

/** Which of `ids` I've added as friends. */
export async function friendIdsAmong(userId: string, ids: string[]): Promise<Set<string>> {
	if (!ids.length) return new Set();
	const rows = await db
		.select({ id: friend.friendId })
		.from(friend)
		.where(and(eq(friend.userId, userId), inArray(friend.friendId, ids)));
	return new Set(rows.map((r) => r.id));
}

export type PersonResult = { id: string; name: string; username: string | null; lists: number };

/**
 * Find people by name or username, for adding friends. Every word typed has to be in their name
 * (anywhere) or start their username, so "jo smi" finds Jo Smith. Anyone with an account can turn
 * up, since few people know each other's usernames, but only names and usernames come back: never
 * email addresses, and no email lookup (it would tell you who has an account). An exact username
 * comes first, then names that start with what was typed, then people with public lists.
 * Anyone can opt out on their account page (user.findable); then only their exact username finds them.
 */
export async function searchPeople(meId: string, q: string, limit = 20): Promise<PersonResult[]> {
	const handle = q.trim().toLowerCase().replace(/^@/, '');
	const words = handle.split(/\s+/).filter(Boolean).slice(0, 5);
	if (handle.length < 2 || !words.length) return [];
	const esc = (s: string) => s.replace(/[%_\\]/g, (c) => `\\${c}`);
	const lists = sql<number>`count(${list.id})`;
	const rows = await db
		.select({ id: user.id, name: user.name, username: user.username, lists })
		.from(user)
		.leftJoin(list, and(eq(list.ownerId, user.id), eq(list.visibility, 'public'), isNull(list.santaId), isNull(list.archivedAt)))
		.where(
			and(
				ne(user.id, meId),
				or(
					eq(user.username, handle),
					// People who've turned off "find me by name" only turn up for their exact username.
					and(eq(user.findable, true), ...words.map((w) => or(like(user.name, `%${esc(w)}%`), like(user.username, `${esc(w)}%`))))
				)
			)
		)
		.groupBy(user.id, user.name, user.username)
		.orderBy(
			sql`${user.username} <=> ${handle} desc`,
			sql`${user.name} like ${`${esc(words[0])}%`} desc`,
			sql`${lists} > 0 desc`,
			asc(user.name),
			asc(user.id)
		)
		.limit(limit);
	return rows.map((r) => ({ ...r, lists: Number(r.lists) }));
}

/** The user with this id, if they exist. */
export async function userExists(id: string): Promise<boolean> {
	if (!id) return false;
	const [u] = await db.select({ id: user.id }).from(user).where(eq(user.id, id)).limit(1);
	return !!u;
}

/** The user with this username, if any (for add/remove forms that post a username). */
export async function userIdByUsername(username: string): Promise<string | null> {
	const handle = username.trim().toLowerCase().replace(/^@/, '');
	if (!handle) return null;
	const [u] = await db.select({ id: user.id }).from(user).where(eq(user.username, handle)).limit(1);
	return u?.id ?? null;
}
