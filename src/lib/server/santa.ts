import { error } from '@sveltejs/kit';
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { db } from './db';
import { friend, list, santa, santaExclusion, santaInvite, santaMember, user } from './db/schema';
import { newId } from './ids';
import { drawAssignments } from './santaDraw';
import { sendSantaAddedEmail, sendSantaAssignmentEmail, sendSantaInviteEmail } from './email';
import { claimInvitesForUser } from './sharing';
import { sendPush } from './push';
import { formatDate, formatPrice, listNames } from '#lib/format';

export type SantaRow = typeof santa.$inferSelect;

export async function getSanta(id: string): Promise<SantaRow | null> {
	const [s] = await db.select().from(santa).where(eq(santa.id, id)).limit(1);
	return s ?? null;
}

export async function getSantaByToken(token: string): Promise<SantaRow | null> {
	const [s] = await db.select().from(santa).where(eq(santa.joinToken, token)).limit(1);
	return s ?? null;
}

export async function membersOf(santaId: string) {
	return db
		.select({
			userId: santaMember.userId,
			name: user.name,
			username: user.username,
			email: user.email,
			listId: santaMember.listId,
			assignedToId: santaMember.assignedToId,
			address: santaMember.address,
			addressByOrganiser: santaMember.addressByOrganiser,
			joinedAt: santaMember.joinedAt,
			seenAt: santaMember.seenAt,
			openedAt: santaMember.openedAt,
			giftSentAt: santaMember.giftSentAt,
			giftReceivedAt: santaMember.giftReceivedAt,
			isAdmin: santaMember.isAdmin
		})
		.from(santaMember)
		.innerJoin(user, eq(user.id, santaMember.userId))
		.where(eq(santaMember.santaId, santaId))
		// Join order; people who joined in the same millisecond by name, so the order never shuffles.
		.orderBy(asc(santaMember.joinedAt), asc(user.name), asc(santaMember.userId));
}

export async function exclusionsOf(santaId: string) {
	return db
		.select({ userA: santaExclusion.userA, userB: santaExclusion.userB })
		.from(santaExclusion)
		.where(eq(santaExclusion.santaId, santaId));
}

/**
 * Join an exchange: creates the member's private Secret Santa wish list. Idempotent.
 * `addedByOrganiser` leaves them unseen until they open the exchange themselves.
 */
export async function joinSanta(s: SantaRow, userId: string, address: string | null = null, addedByOrganiser = false) {
	const [existing] = await db
		.select()
		.from(santaMember)
		.where(and(eq(santaMember.santaId, s.id), eq(santaMember.userId, userId)))
		.limit(1);
	if (existing) return;
	if (s.status !== 'open') error(400, 'Names have already been drawn for this Secret Santa.');
	const listId = newId();
	await db.transaction(async (tx) => {
		await tx.insert(list).values({ id: listId, ownerId: userId, title: s.name, santaId: s.id, visibility: 'private' });
		await tx.insert(santaMember).values({ santaId: s.id, userId, listId, address, seenAt: addedByOrganiser ? null : new Date() });
		// Whatever invites they had for this exchange are used up now.
		const [u] = await tx.select({ email: user.email }).from(user).where(eq(user.id, userId)).limit(1);
		await tx
			.delete(santaInvite)
			.where(and(eq(santaInvite.santaId, s.id), or(eq(santaInvite.userId, userId), eq(santaInvite.email, (u?.email ?? '').toLowerCase()))));
	});
}

/** The member has opened the exchange themselves (first time only). */
export async function markSantaSeen(santaId: string, userId: string) {
	await db
		.update(santaMember)
		.set({ seenAt: new Date() })
		.where(and(eq(santaMember.santaId, santaId), eq(santaMember.userId, userId), isNull(santaMember.seenAt)));
}

export async function leaveSanta(s: SantaRow, userId: string) {
	if (s.status !== 'open') error(400, "You can't leave after names have been drawn.");
	const [m] = await db
		.select()
		.from(santaMember)
		.where(and(eq(santaMember.santaId, s.id), eq(santaMember.userId, userId)))
		.limit(1);
	if (!m) return;
	await db.transaction(async (tx) => {
		await tx.delete(santaMember).where(and(eq(santaMember.santaId, s.id), eq(santaMember.userId, userId)));
		await tx
			.delete(santaExclusion)
			.where(and(eq(santaExclusion.santaId, s.id), or(eq(santaExclusion.userA, userId), eq(santaExclusion.userB, userId))));
		// The Santa list only holds references to the member's items; deleting it keeps their items.
		if (m.listId) await tx.delete(list).where(eq(list.id, m.listId));
	});
}

/**
 * Draw names. Returns an error message when the draw is impossible.
 * Emails each member their match after the assignments are saved.
 */
export async function runDraw(s: SantaRow, baseUrl: string): Promise<string | null> {
	if (s.status !== 'open') return 'Names have already been drawn.';
	const members = await membersOf(s.id);
	if (members.length < 3) return 'You need at least 3 people to draw names.';
	if (s.requireAddress) {
		const missing = members.filter((m) => !m.address).map((m) => m.name);
		if (missing.length) return `Still waiting for an address from ${listNames(missing)}.`;
	}
	const excl = await exclusionsOf(s.id);
	const result = drawAssignments(
		members.map((m) => m.userId),
		excl.map((e) => [e.userA, e.userB] as const)
	);
	if (!result) return "These rules make a draw impossible — remove an exclusion or invite more people.";

	await db.transaction(async (tx) => {
		for (const [giver, receiver] of result) {
			await tx
				.update(santaMember)
				.set({ assignedToId: receiver })
				.where(and(eq(santaMember.santaId, s.id), eq(santaMember.userId, giver)));
		}
		await tx.update(santa).set({ status: 'drawn', drawnAt: sql`now(3)` }).where(eq(santa.id, s.id));
	});

	const byId = new Map(members.map((m) => [m.userId, m]));
	const budget = formatPrice(s.priceLimit, s.currency);
	await Promise.allSettled(
		[...result].map(([giver, receiver]) =>
			sendSantaAssignmentEmail({
				email: byId.get(giver)!.email,
				santaName: s.name,
				recipientName: byId.get(receiver)!.name,
				budget,
				exchangeDate: formatDate(s.exchangeDate),
				url: `${baseUrl}/santa/${s.id}`
			})
		)
	);
	// Never who you're buying for: notifications show on locked screens.
	await sendPush(
		members.map((m) => m.userId),
		{ title: `Names drawn for ${s.name}`, body: "See who you're buying for.", url: `/santa/${s.id}`, tag: `santa-${s.id}` }
	);
	return null;
}

/** The address someone last gave for another exchange, to save them typing it again. */
export async function lastAddress(userId: string, exceptSantaId: string): Promise<string | null> {
	const [row] = await db
		.select({ address: santaMember.address })
		.from(santaMember)
		.where(and(eq(santaMember.userId, userId), sql`${santaMember.santaId} <> ${exceptSantaId}`, sql`${santaMember.address} is not null`))
		.orderBy(desc(santaMember.joinedAt))
		.limit(1);
	return row?.address ?? null;
}

/** Make a member an admin, or stop them being one. False when they aren't taking part. */
export async function setSantaAdmin(santaId: string, userId: string, on: boolean): Promise<boolean> {
	const [res] = await db
		.update(santaMember)
		.set({ isAdmin: on })
		.where(and(eq(santaMember.santaId, santaId), eq(santaMember.userId, userId)));
	return res.affectedRows > 0;
}

/** Save a member's address. `byOrganiser` when the organiser typed it in for them. */
export async function setAddress(santaId: string, userId: string, address: string | null, byOrganiser = false) {
	await db
		.update(santaMember)
		.set({ address, addressByOrganiser: byOrganiser && address !== null })
		.where(and(eq(santaMember.santaId, santaId), eq(santaMember.userId, userId)));
}

export interface SantaSummary {
	id: string;
	name: string;
	status: 'open' | 'drawn';
	budget: string | null;
	exchangeDate: string | null;
	isOrganiser: boolean;
	isMember: boolean;
	memberCount: number;
	recipient: { name: string; listId: string | null } | null;
}

/** Exchanges the user organises or plays in, with who they're buying for once drawn. */
export async function mySantas(userId: string): Promise<SantaSummary[]> {
	const rows = await db
		.selectDistinct({ s: santa })
		.from(santa)
		.leftJoin(santaMember, and(eq(santaMember.santaId, santa.id), eq(santaMember.userId, userId)))
		.where(or(eq(santa.ownerId, userId), sql`${santaMember.userId} is not null`))
		.orderBy(asc(santa.createdAt));
	const ids = rows.map((r) => r.s.id);
	if (!ids.length) return [];

	const members = await db
		.select({
			santaId: santaMember.santaId,
			userId: santaMember.userId,
			name: user.name,
			listId: santaMember.listId,
			assignedToId: santaMember.assignedToId,
			isAdmin: santaMember.isAdmin
		})
		.from(santaMember)
		.innerJoin(user, eq(user.id, santaMember.userId))
		.where(inArray(santaMember.santaId, ids));

	return rows.map(({ s }) => {
		const ms = members.filter((m) => m.santaId === s.id);
		const me = ms.find((m) => m.userId === userId);
		const rec = me?.assignedToId ? ms.find((m) => m.userId === me.assignedToId) : null;
		return {
			id: s.id,
			name: s.name,
			status: s.status,
			budget: formatPrice(s.priceLimit, s.currency),
			exchangeDate: s.exchangeDate,
			isOrganiser: s.ownerId === userId || !!me?.isAdmin,
			isMember: !!me,
			memberCount: ms.length,
			recipient: rec ? { name: rec.name, listId: rec.listId } : null
		};
	});
}

// ── Organiser: invites and adding people ─────────────────────────────────────

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseEmail(raw: unknown): { email: string } | { error: string } {
	const email = String(raw ?? '')
		.trim()
		.toLowerCase();
	if (!EMAIL_RE.test(email) || email.length > 255) return { error: 'Enter a full email address.' };
	return { email };
}

export function parsePersonName(raw: unknown): { name: string } | { error: string } {
	const name = String(raw ?? '').trim();
	if (!name) return { error: 'Enter their name.' };
	if (name.length > 60) return { error: 'Keep the name under 60 characters.' };
	return { name };
}

type Organiser = { id: string; name: string; email: string };
type Who = { friendId: string } | { email: string };

/** A friend of the organiser's, by id. Null if they aren't on the organiser's friends list. */
async function organisersFriend(organiserId: string, friendId: string) {
	const [row] = await db
		.select({ id: user.id, name: user.name, email: user.email })
		.from(friend)
		.innerJoin(user, eq(user.id, friend.friendId))
		.where(and(eq(friend.userId, organiserId), eq(friend.friendId, friendId)))
		.limit(1);
	return row ?? null;
}

async function userByEmail(email: string) {
	const [row] = await db.select({ id: user.id, name: user.name, email: user.email }).from(user).where(eq(user.email, email)).limit(1);
	return row ?? null;
}

async function isMemberOf(santaId: string, userId: string) {
	const [row] = await db
		.select({ userId: santaMember.userId })
		.from(santaMember)
		.where(and(eq(santaMember.santaId, santaId), eq(santaMember.userId, userId)))
		.limit(1);
	return !!row;
}

/** Pending invites, oldest first. Names only for people on Wrappy who are the organiser's friends. */
export async function invitesOf(santaId: string) {
	return db
		.select({ id: santaInvite.id, email: santaInvite.email, userId: santaInvite.userId, name: user.name })
		.from(santaInvite)
		.leftJoin(user, eq(user.id, santaInvite.userId))
		.where(eq(santaInvite.santaId, santaId))
		.orderBy(asc(santaInvite.createdAt), asc(santaInvite.email));
}

/** Open exchanges this person has been invited to and hasn't joined yet. */
export async function myInvites(userId: string, email: string) {
	return db
		.selectDistinct({ id: santa.id, name: santa.name, joinToken: santa.joinToken, organiserName: user.name })
		.from(santaInvite)
		.innerJoin(santa, eq(santa.id, santaInvite.santaId))
		.innerJoin(user, eq(user.id, santa.ownerId))
		.where(and(eq(santa.status, 'open'), or(eq(santaInvite.userId, userId), eq(santaInvite.email, email.toLowerCase()))))
		.orderBy(asc(santa.name));
}

/**
 * Invite a friend or an email address. They get an email (and a notification if they're on
 * Wrappy) with the join link, and join themselves. Asking again re-sends the email.
 */
export async function inviteToSanta(s: SantaRow, organiser: Organiser, who: Who, origin: string): Promise<{ error: string } | { invited: string }> {
	if (s.status !== 'open') return { error: 'Names have already been drawn.' };
	let target: { id: string | null; name: string | null; email: string };
	if ('friendId' in who) {
		const f = await organisersFriend(organiser.id, who.friendId);
		if (!f) return { error: 'Pick one of your friends.' };
		target = { id: f.id, name: f.name, email: f.email.toLowerCase() };
	} else {
		const u = await userByEmail(who.email);
		// Never show the account's name here: that would reveal who has an account.
		target = { id: u?.id ?? null, name: null, email: who.email };
	}
	if (target.email === organiser.email.toLowerCase() || target.id === organiser.id) {
		return { error: 'That’s you — use “Count me in” to take part.' };
	}
	if (target.id && (await isMemberOf(s.id, target.id))) return { error: `${target.name ?? target.email} is already taking part.` };

	await db
		.insert(santaInvite)
		.values({ id: newId(), santaId: s.id, email: target.email, userId: target.id })
		.onDuplicateKeyUpdate({ set: { userId: target.id } });
	const url = `${origin}/santa/join/${s.joinToken}`;
	await sendSantaInviteEmail({ email: target.email, organiserName: organiser.name, santaName: s.name, url }).catch(() => {});
	if (target.id) {
		await sendPush([target.id], { title: `${organiser.name} invited you to ${s.name}`, body: 'Join the Secret Santa.', url: `/santa/join/${s.joinToken}`, tag: `santa-${s.id}` });
	}
	return { invited: target.name ?? target.email };
}

export async function cancelInvite(santaId: string, inviteId: string) {
	await db.delete(santaInvite).where(and(eq(santaInvite.santaId, santaId), eq(santaInvite.id, inviteId)));
}

/**
 * The organiser adds someone straight in: a friend, anyone by email, or someone new (name +
 * email), for whom we make a Wrappy account they can sign in to with that email. They're emailed
 * either way, and can leave like anyone else. `address` is optional and marked as the organiser's.
 */
export async function addPersonToSanta(
	s: SantaRow,
	organiser: Organiser,
	who: { friendId: string } | { name: string; email: string },
	address: string | null,
	origin: string
): Promise<{ error: string } | { added: string }> {
	if (s.status !== 'open') return { error: 'Names have already been drawn.' };
	let person: { id: string; name: string; email: string };
	let newAccount = false;
	if ('friendId' in who) {
		const f = await organisersFriend(organiser.id, who.friendId);
		if (!f) return { error: 'Pick one of your friends.' };
		person = f;
	} else {
		if (who.email === organiser.email.toLowerCase()) return { error: 'That’s you — use “Count me in” to take part.' };
		const existing = await userByEmail(who.email);
		if (existing) person = existing;
		else {
			const id = newId();
			// Inserted with a duplicate guard: two adds of the same new email at once make one account.
			await db.insert(user).ignore().values({ id, name: who.name, email: who.email, emailVerified: false });
			const made = await userByEmail(who.email);
			if (!made) return { error: 'Something went wrong. Try again.' };
			newAccount = made.id === id;
			person = made;
			if (newAccount) await claimInvitesForUser(made.id, made.email);
		}
	}
	if (person.id === organiser.id) return { error: 'That’s you — use “Count me in” to take part.' };
	if (await isMemberOf(s.id, person.id)) return { error: `${person.name} is already taking part.` };

	await joinSanta(s, person.id, address, true);
	if (address) await setAddress(s.id, person.id, address, true);

	const url = `${origin}/santa/${s.id}`;
	await sendSantaAddedEmail({ email: person.email, organiserName: organiser.name, santaName: s.name, url, newAccount }).catch(() => {});
	if (!newAccount) {
		await sendPush([person.id], { title: `You're in ${s.name}`, body: `${organiser.name} added you to their Secret Santa.`, url: `/santa/${s.id}`, tag: `santa-${s.id}` });
	}
	return { added: person.name };
}

/**
 * Mark the present for `recipientId` sent (by their Santa) or received (by the recipient), or undo
 * it. Both live on the recipient's row. The other side gets a push the first time it's set; a
 * recipient is only ever told "your Santa", never who.
 */
export async function setGiftStatus(
	s: SantaRow,
	recipientId: string,
	field: 'sent' | 'received',
	on: boolean,
	notify: { giverId: string; recipientName: string }
) {
	const col = field === 'sent' ? santaMember.giftSentAt : santaMember.giftReceivedAt;
	const where = and(eq(santaMember.santaId, s.id), eq(santaMember.userId, recipientId));
	if (!on) {
		await db.update(santaMember).set(field === 'sent' ? { giftSentAt: null } : { giftReceivedAt: null }).where(where);
		return;
	}
	// Only the first time: ticking it again keeps the original date and doesn't notify twice.
	const [res] = await db
		.update(santaMember)
		.set(field === 'sent' ? { giftSentAt: new Date() } : { giftReceivedAt: new Date() })
		.where(and(where, isNull(col)));
	if (!res.affectedRows) return;
	if (field === 'sent') {
		await sendPush([recipientId], {
			title: 'Your Secret Santa has sent your present',
			body: `In ${s.name}. Let them know when it arrives.`,
			url: `/santa/${s.id}`,
			tag: `santa-gift-${s.id}-sent`
		});
	} else {
		await sendPush([notify.giverId], {
			title: `${notify.recipientName.split(' ')[0]} has their present`,
			body: `In ${s.name}.`,
			url: `/santa/${s.id}`,
			tag: `santa-gift-${s.id}-received`
		});
	}
}
