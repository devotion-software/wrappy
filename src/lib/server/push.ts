import { createHash } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import webpush from 'web-push';
import { db } from './db';
import { pushDigest, pushSubscription, user } from './db/schema';
import { activityFor, lastSeen } from './activity';
import { newId } from './ids';
import { reportError } from './errors';

/**
 * Web push: phone and desktop notifications for the browsers someone turned them on in.
 *
 * Off unless VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are set. Notifications can show on a locked
 * screen, so they say as little as possible: never what's in a Secret Santa note, never who
 * anyone's buying for, and (like everything else) never anything about reservations.
 */

export interface PushMessage {
	title: string;
	body: string;
	/** Where tapping it goes (a path on this site). */
	url: string;
	/** Notifications with the same tag replace each other rather than piling up. */
	tag: string;
}

export interface StoredSubscription {
	endpoint: string;
	keys: { p256dh: string; auth: string };
}

type Sender = (sub: StoredSubscription, payload: string) => Promise<void>;

export function pushPublicKey(): string | null {
	return process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY ? process.env.VAPID_PUBLIC_KEY : null;
}

const realSender: Sender = async (sub, payload) => {
	await webpush.sendNotification(sub, payload, {
		vapidDetails: {
			subject: process.env.VAPID_SUBJECT || 'mailto:hello@wrappy.gift',
			publicKey: process.env.VAPID_PUBLIC_KEY!,
			privateKey: process.env.VAPID_PRIVATE_KEY!
		},
		TTL: 24 * 60 * 60,
		timeout: 5000
	});
};
let sender: Sender = realSender;

/** For tests: capture notifications instead of sending them. Pass nothing to go back to sending. */
export function setPushSender(fn?: Sender) {
	sender = fn ?? realSender;
}

/**
 * Push services browsers actually use. Subscriptions name a URL our server will POST to, so only
 * these are accepted: anything else could point the server at somewhere it shouldn't go.
 */
const PUSH_HOSTS = ['fcm.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];

export function isPushEndpoint(raw: string): boolean {
	try {
		const u = new URL(raw);
		if (u.protocol !== 'https:' || u.port || u.username || u.password) return false;
		return PUSH_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
	} catch {
		return false;
	}
}

const hash = (endpoint: string) => createHash('sha256').update(endpoint).digest('hex');

/** Check what the browser sent: a push service URL and the two keys. */
export function parseSubscription(input: unknown): StoredSubscription | null {
	if (!input || typeof input !== 'object') return null;
	const o = input as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
	const { endpoint } = o;
	const p256dh = o.keys?.p256dh;
	const auth = o.keys?.auth;
	if (typeof endpoint !== 'string' || endpoint.length > 2000 || !isPushEndpoint(endpoint)) return null;
	if (typeof p256dh !== 'string' || !/^[\w-]{40,200}$/.test(p256dh)) return null;
	if (typeof auth !== 'string' || !/^[\w-]{8,100}$/.test(auth)) return null;
	return { endpoint, keys: { p256dh, auth } };
}

/** Save this browser for this person. A browser that was someone else's before moves to them. */
export async function saveSubscription(userId: string, sub: StoredSubscription): Promise<void> {
	const row = { userId, endpoint: sub.endpoint, endpointHash: hash(sub.endpoint), p256dh: sub.keys.p256dh, auth: sub.keys.auth };
	await db
		.insert(pushSubscription)
		.values({ id: newId(), ...row })
		.onDuplicateKeyUpdate({ set: { userId, p256dh: row.p256dh, auth: row.auth } });
}

export async function removeSubscription(userId: string, endpoint: string): Promise<void> {
	await db.delete(pushSubscription).where(and(eq(pushSubscription.userId, userId), eq(pushSubscription.endpointHash, hash(endpoint))));
}

export async function hasSubscription(userId: string, endpoint: string): Promise<boolean> {
	const [r] = await db
		.select({ id: pushSubscription.id })
		.from(pushSubscription)
		.where(and(eq(pushSubscription.userId, userId), eq(pushSubscription.endpointHash, hash(endpoint))))
		.limit(1);
	return !!r;
}

/**
 * Send a notification to every browser these people turned notifications on in. Never throws, so
 * a push failure can't break whatever triggered it. Browsers that have gone away are forgotten.
 * Returns how many were delivered.
 */
export async function sendPush(userIds: string[], msg: PushMessage): Promise<number> {
	if (!userIds.length || !pushPublicKey()) return 0;
	try {
		const subs = await db.select().from(pushSubscription).where(inArray(pushSubscription.userId, [...new Set(userIds)]));
		const payload = JSON.stringify(msg);
		const results = await Promise.allSettled(subs.map((s) => sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload)));
		const gone: string[] = [];
		let sent = 0;
		results.forEach((r, i) => {
			if (r.status === 'fulfilled') return void sent++;
			const status = (r.reason as { statusCode?: number })?.statusCode;
			// 404/410: the browser unsubscribed or the subscription expired.
			if (status === 404 || status === 410) gone.push(subs[i].id);
			else console.error(`[push] ${status ?? ''} sending to ${new URL(subs[i].endpoint).hostname}`, (r.reason as Error)?.message ?? r.reason);
		});
		if (gone.length) await db.delete(pushSubscription).where(inArray(pushSubscription.id, gone));
		return sent;
	} catch (e) {
		await reportError(e, { source: 'push' });
		return 0;
	}
}

/** "Ann shared a list with you". */
export const sharedMessage = (ownerName: string, l: { id: string; title: string }): PushMessage => ({
	title: `${ownerName} shared a list with you`,
	body: l.title,
	url: `/lists/${l.id}`,
	tag: `shared-${l.id}`
});

// ── "New items" round ────────────────────────────────────────────────────────

/** Who has notifications on, for the hourly "new items" round. */
async function subscribers(): Promise<{ id: string; email: string }[]> {
	return db.selectDistinct({ id: user.id, email: user.email }).from(pushSubscription).innerJoin(user, eq(user.id, pushSubscription.userId));
}

/**
 * Once an hour (with the reminders): tell people with notifications on about items added to lists
 * they can see, since they last looked at What's new or were last told, whichever is later. One
 * notification each, however many lists. Uses What's new's own rules, so it never says more.
 */
export async function runItemsPush(now = new Date()): Promise<number> {
	if (!pushPublicKey()) return 0;
	let sent = 0;
	for (const me of await subscribers()) {
		const [digest] = await db.select({ at: pushDigest.sentAt }).from(pushDigest).where(eq(pushDigest.userId, me.id)).limit(1);
		const seen = await lastSeen(me.id);
		const after = [digest?.at, seen].filter((d): d is Date => !!d).reduce<Date | undefined>((a, b) => (!a || b > a ? b : a), undefined);
		// Only the last day: someone who turns notifications on isn't told about a month of news.
		const dayAgo = new Date(now.getTime() - 86_400_000);
		const since = new Date(Math.max(after ? after.getTime() + 1 : 0, dayAgo.getTime()));
		const items = (await activityFor(me, now, since)).filter((e) => e.kind === 'items');
		if (!items.length) continue;
		await sendPush([me.id], itemsMessage(items));
		await db.insert(pushDigest).values({ userId: me.id, sentAt: now }).onDuplicateKeyUpdate({ set: { sentAt: now } });
		sent++;
	}
	return sent;
}

type ItemsEntry = { listTitle: string; ownerName: string; titles: string[]; count: number; listId: string };

export function itemsMessage(entries: ItemsEntry[]): PushMessage {
	const lists = new Set(entries.map((e) => e.listId));
	if (lists.size === 1) {
		const e = entries[0];
		const count = entries.reduce((n, x) => n + x.count, 0);
		const first = e.ownerName.split(' ')[0];
		return {
			title: `New on ${e.listTitle}`,
			body: count === 1 ? `${first} added ${e.titles[0]}.` : `${first} added ${count} things.`,
			url: `/lists/${e.listId}`,
			tag: 'new-items'
		};
	}
	return { title: 'New on lists you can see', body: `${lists.size} lists have new things on them.`, url: '/activity', tag: 'new-items' };
}
