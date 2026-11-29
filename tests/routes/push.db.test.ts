import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { itemList, listShare, pushDigest, pushSubscription, user } from '#lib/server/db/schema';
import {
	isPushEndpoint,
	itemsMessage,
	parseSubscription,
	removeSubscription,
	runItemsPush,
	saveSubscription,
	sendPush,
	setPushSender,
	type PushMessage
} from '#lib/server/push';
import { markSeen } from '#lib/server/activity';
import { runDraw } from '#lib/server/santa';
import { sendMessage } from '#lib/server/santaMessages';
import { actions } from '../../src/routes/(app-public)/lists/[id]/+page.server';
import { addSantaMember, createItem, createList, createSanta, createUser, setDrawn, share, type TestUser } from '../helpers/fixtures';
import { fakeEvent, outcome } from '../helpers/event';

const keys = { p256dh: `B${'A'.repeat(86)}`, auth: 'A'.repeat(22) };
let n = 0;
const endpoint = () => `https://fcm.googleapis.com/fcm/send/test-${Date.now()}-${n++}`;

/** Everything "sent", by endpoint. */
let sent: { endpoint: string; msg: PushMessage }[] = [];
let fail: Record<string, number> = {};

beforeAll(() => {
	process.env.VAPID_PUBLIC_KEY = 'test-public';
	process.env.VAPID_PRIVATE_KEY = 'test-private';
	setPushSender(async (sub, payload) => {
		if (fail[sub.endpoint]) throw Object.assign(new Error('push service said no'), { statusCode: fail[sub.endpoint] });
		sent.push({ endpoint: sub.endpoint, msg: JSON.parse(payload) });
	});
});
afterEach(() => {
	sent = [];
	fail = {};
});
afterAll(() => {
	setPushSender();
	delete process.env.VAPID_PUBLIC_KEY;
	delete process.env.VAPID_PRIVATE_KEY;
});

async function subscribed(over: Parameters<typeof createUser>[0] = {}) {
	const u = await createUser(over);
	const e = endpoint();
	await saveSubscription(u.id, { endpoint: e, keys });
	return Object.assign(u, { endpoint: e });
}
const to = (u: { endpoint: string }) => sent.filter((s) => s.endpoint === u.endpoint).map((s) => s.msg);

describe('subscriptions', () => {
	it('only accepts real push services', () => {
		expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
		expect(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc')).toBe(true);
		expect(isPushEndpoint('https://web.push.apple.com/abc')).toBe(true);
		expect(isPushEndpoint('https://wns2-par02p.notify.windows.com/w/?token=abc')).toBe(true);
		for (const bad of [
			'http://fcm.googleapis.com/x',
			'https://fcm.googleapis.com:8443/x',
			'https://evilfcm.googleapis.com.attacker.test/x',
			'https://notgoogleapis.com/x',
			'https://169.254.169.254/latest',
			'https://localhost/x',
			'not a url'
		])
			expect(isPushEndpoint(bad), bad).toBe(false);
		expect(parseSubscription({ endpoint: 'https://fcm.googleapis.com/x', keys })).toEqual({ endpoint: 'https://fcm.googleapis.com/x', keys });
		expect(parseSubscription({ endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: '<script>', auth: keys.auth } })).toBeNull();
		expect(parseSubscription(null)).toBeNull();
	});

	it('a browser belongs to whoever subscribed it last, and can be removed', async () => {
		const [a, b] = [await createUser(), await createUser()];
		const e = endpoint();
		await saveSubscription(a.id, { endpoint: e, keys });
		await saveSubscription(b.id, { endpoint: e, keys });
		const rows = await db.select().from(pushSubscription).where(eq(pushSubscription.endpoint, e));
		expect(rows.map((r) => r.userId)).toEqual([b.id]);
		await removeSubscription(a.id, e); // not theirs any more
		expect(await db.select().from(pushSubscription).where(eq(pushSubscription.endpoint, e))).toHaveLength(1);
		await removeSubscription(b.id, e);
		expect(await db.select().from(pushSubscription).where(eq(pushSubscription.endpoint, e))).toHaveLength(0);
	});

	it('goes with the account', async () => {
		const u = await subscribed();
		await db.delete(user).where(eq(user.id, u.id));
		expect(await db.select().from(pushSubscription).where(eq(pushSubscription.userId, u.id))).toEqual([]);
	});
});

describe('sendPush', () => {
	const msg = { title: 'Hi', body: 'There', url: '/activity', tag: 't' };

	it('sends to every device, and forgets ones the push service says are gone', async () => {
		const u = await subscribed();
		const phone = endpoint();
		await saveSubscription(u.id, { endpoint: phone, keys });
		const broken = endpoint();
		await saveSubscription(u.id, { endpoint: broken, keys });
		fail[broken] = 410;
		expect(await sendPush([u.id], msg)).toBe(2);
		expect(sent.map((s) => s.msg)).toEqual([msg, msg]);
		const left = await db.select({ e: pushSubscription.endpoint }).from(pushSubscription).where(eq(pushSubscription.userId, u.id));
		expect(left.map((r) => r.e).sort()).toEqual([u.endpoint, phone].sort());
	});

	it('keeps a device after other failures, and does nothing without keys', async () => {
		const u = await subscribed();
		fail[u.endpoint] = 500;
		expect(await sendPush([u.id], msg)).toBe(0);
		expect(await db.select().from(pushSubscription).where(eq(pushSubscription.userId, u.id))).toHaveLength(1);

		delete fail[u.endpoint];
		const key = process.env.VAPID_PRIVATE_KEY;
		delete process.env.VAPID_PRIVATE_KEY;
		expect(await sendPush([u.id], msg)).toBe(0);
		process.env.VAPID_PRIVATE_KEY = key;
		expect(sent).toEqual([]);
	});
});

describe('what triggers a notification', () => {
	it('sharing a list with someone who has an account', async () => {
		const owner = await createUser({ name: 'Ann Rivers' });
		const l = await createList(owner, { title: 'Ann turns 30' });
		const bob = await subscribed();
		const out = await outcome(() =>
			actions.share(fakeEvent({ user: owner, params: { id: l.id }, path: `/lists/${l.id}`, form: { email: bob.email } }))
		);
		expect(out).toMatchObject({ kind: 'ok' });
		expect(to(bob)).toEqual([{ title: 'Ann Rivers shared a list with you', body: 'Ann turns 30', url: `/lists/${l.id}`, tag: `shared-${l.id}` }]);
	});

	it('a Secret Santa draw, without saying who anyone is buying for', async () => {
		const org = await subscribed({ name: 'Org' });
		const people = [org, await subscribed({ name: 'Zed Unique' }), await subscribed({ name: 'Yan Unique' })];
		const s = await createSanta(org, { name: 'Office' });
		for (const p of people) await addSantaMember(s, p);
		expect(await runDraw(s, 'https://x.test')).toBeNull();
		for (const p of people) expect(to(p)).toEqual([{ title: 'Names drawn for Office', body: "See who you're buying for.", url: `/santa/${s.id}`, tag: `santa-${s.id}` }]);
		expect(JSON.stringify(sent)).not.toMatch(/Zed|Yan/);
	});

	it('a Secret Santa note: anonymous from your Santa, and never what it says', async () => {
		const org = await createUser();
		const giver = await subscribed({ name: 'Gill Giver' });
		const getter = await subscribed({ name: 'Rob Recipient' });
		const s = await createSanta(org, { name: 'Office' });
		for (const u of [org, giver, getter]) await addSantaMember(s, u);
		await setDrawn(s, [
			[giver, getter],
			[getter, org],
			[org, giver]
		]);
		await sendMessage({ ...s, status: 'drawn' }, giver, 'toRecipient', 'Secret question about socks', 'https://x.test');
		await sendMessage({ ...s, status: 'drawn' }, getter, 'toSanta', 'Size 9 please', 'https://x.test');
		expect(to(getter)).toEqual([expect.objectContaining({ title: 'A note from your Secret Santa', body: 'In Office. Tap to read it.' })]);
		expect(to(giver)).toEqual([expect.objectContaining({ title: 'Rob replied', url: `/santa/${s.id}#messages` })]);
		expect(JSON.stringify(sent)).not.toMatch(/Gill|socks|Size 9/);
	});
});

describe('the hourly "new items" round', () => {
	async function sharedWith(bob: TestUser, title: string) {
		const ann = await createUser({ name: 'Ann Rivers' });
		const l = await createList(ann, { title });
		const id = await share(l, bob);
		await db.update(listShare).set({ createdAt: new Date(Date.now() - 60 * 60_000) }).where(eq(listShare.id, id));
		return { ann, l };
	}

	it('tells people once about items added since they last looked or were told', async () => {
		const bob = await subscribed();
		const { ann, l } = await sharedWith(bob, 'Ann turns 30');
		await createItem(ann, { title: 'Kite' }, { lists: [l] });

		await runItemsPush();
		expect(to(bob)).toEqual([{ title: 'New on Ann turns 30', body: 'Ann added Kite.', url: `/lists/${l.id}`, tag: 'new-items' }]);
		sent = [];
		await runItemsPush();
		expect(to(bob)).toEqual([]);

		// Something new, but they've looked at What's new since: nothing to tell.
		await createItem(ann, { title: 'Scarf' }, { lists: [l] });
		await markSeen(bob.id, new Date(Date.now() + 1000));
		await runItemsPush(new Date(Date.now() + 2000));
		expect(to(bob)).toEqual([]);
	});

	it('one notification however many lists, and nothing for people without notifications', async () => {
		const bob = await subscribed();
		const quiet = await createUser();
		const a = await sharedWith(bob, 'One');
		const b = await sharedWith(bob, 'Two');
		await share(a.l, quiet);
		await createItem(a.ann, {}, { lists: [a.l] });
		await createItem(b.ann, {}, { lists: [b.l] });
		await runItemsPush();
		expect(to(bob)).toEqual([{ title: 'New on lists you can see', body: '2 lists have new things on them.', url: '/activity', tag: 'new-items' }]);
		expect(await db.select().from(pushDigest).where(eq(pushDigest.userId, quiet.id))).toEqual([]);
	});

	it('doesn’t dig up more than a day of news', async () => {
		const bob = await subscribed();
		const { ann, l } = await sharedWith(bob, 'Old');
		const it = await createItem(ann, {}, { lists: [l] });
		await db.update(itemList).set({ addedAt: new Date(Date.now() - 2 * 86_400_000) }).where(eq(itemList.itemId, it.id));
		await db.update(listShare).set({ createdAt: new Date(Date.now() - 3 * 86_400_000) }).where(eq(listShare.listId, l.id));
		await runItemsPush();
		expect(to(bob)).toEqual([]);
	});

	it('words it for one list', () => {
		const e = { listId: 'l', listTitle: 'Xmas', ownerName: 'Ann Rivers', titles: ['A', 'B', 'C'], count: 5 };
		expect(itemsMessage([e]).body).toBe('Ann added 5 things.');
	});
});
