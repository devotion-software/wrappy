import { and, asc, eq, inArray } from 'drizzle-orm';
import { db } from './db';
import { friend, user } from './db/schema';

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

/** The user with this username, if any (for add/remove forms that post a username). */
export async function userIdByUsername(username: string): Promise<string | null> {
	const handle = username.trim().toLowerCase().replace(/^@/, '');
	if (!handle) return null;
	const [u] = await db.select({ id: user.id }).from(user).where(eq(user.username, handle)).limit(1);
	return u?.id ?? null;
}
