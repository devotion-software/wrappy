import { describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import {
	friendGroup,
	item,
	itemClaim,
	list,
	listExtra,
	receivedFrom,
	receivedGift,
	santa,
	session,
	user
} from '#lib/server/db/schema';
import { accountSummary, DELETED_NAME, deleteAccount, exportAccount } from '#lib/server/account';
import { createGroup, joinGroup } from '#lib/server/groups';
import { newId } from '#lib/server/ids';
import { NOT_CONFIRMED } from '#lib/server/confirmed';
import { load, actions } from '../../src/routes/(app)/account/+page.server';
import { GET as exportGet } from '../../src/routes/(app)/account/export/+server';
import { addSantaMember, claim, createItem, createList, createSanta, createUser, markReceived, share, view, type TestUser } from '../helpers/fixtures';
import { fakeEvent, ok, outcome } from '../helpers/event';

const nameOf = async (id: string) => (await db.select({ name: user.name }).from(user).where(eq(user.id, id)))[0]?.name;
const claimsOn = (itemId: string) => db.select().from(itemClaim).where(eq(itemClaim.itemId, itemId));
const extra = async (id: string) => (await db.select().from(listExtra).where(eq(listExtra.id, id)))[0];

/** Gina gives presents on Olly's list, has a list of her own, and Olly has noted a present from her. */
async function scene() {
	const gina = await createUser({ name: 'Gina Giver' });
	const olly = await createUser({ name: 'Olly Owner' });
	const ollyList = await createList(olly, { visibility: 'public' });
	await share(ollyList, gina);
	await view(ollyList, gina);
	const scarf = await createItem(olly, { title: 'Scarf' }, { lists: [ollyList] });
	const book = await createItem(olly, { title: 'Book' }, { lists: [ollyList] });
	await claim(scarf, gina, 'buying');
	await claim(book, gina, 'bought');
	// Ideas: one Olly's friend Sam added that Gina is getting, one Gina got herself, one Gina added that Sam is getting,
	// and one of Gina's that nobody is getting yet.
	const sam = await createUser({ name: 'Sam' });
	const ids = { samIdea: newId(), ginaGot: newId(), ginaIdeaSamGets: newId(), ginaLoose: newId() };
	await db.insert(listExtra).values([
		{ id: ids.samIdea, listId: ollyList.id, userId: sam.id, title: 'Gloves', claimerId: gina.id, status: 'buying' },
		{ id: ids.ginaGot, listId: ollyList.id, userId: gina.id, title: 'Candle', claimerId: gina.id, status: 'bought' },
		{ id: ids.ginaIdeaSamGets, listId: ollyList.id, userId: gina.id, title: 'Hat', claimerId: sam.id, status: 'buying' },
		{ id: ids.ginaLoose, listId: ollyList.id, userId: gina.id, title: 'Mug' }
	]);
	const noted = newId();
	await db.insert(receivedGift).values({ id: noted, ownerId: olly.id, giverId: gina.id, title: 'Socks' });
	await markReceived(olly, gina);
	const ginaList = await createList(gina, { title: 'Gina birthday' });
	const ginaItem = await createItem(gina, { title: 'Kite' }, { lists: [ginaList] });
	return { gina, olly, sam, ollyList, scarf, book, ids, noted, ginaList, ginaItem };
}

describe('deleteAccount', () => {
	it('keeping presents: they stay reserved under "Deleted account"; everything of hers goes', async () => {
		const s = await scene();
		expect(await accountSummary(s.gina.id)).toEqual({ lists: 1, items: 1, presents: 4 });
		await deleteAccount(s.gina, true);

		expect(await db.select().from(user).where(eq(user.id, s.gina.id))).toEqual([]);
		const [scarfClaim] = await claimsOn(s.scarf.id);
		expect(scarfClaim.status).toBe('buying');
		expect(await nameOf(scarfClaim.userId)).toBe(DELETED_NAME);
		expect((await claimsOn(s.book.id))[0]).toMatchObject({ status: 'bought', userId: scarfClaim.userId });
		const ghost = scarfClaim.userId;

		expect(await extra(s.ids.samIdea)).toMatchObject({ claimerId: ghost, status: 'buying' });
		expect(await extra(s.ids.ginaGot)).toMatchObject({ userId: ghost, claimerId: ghost, status: 'bought' });
		expect(await extra(s.ids.ginaIdeaSamGets)).toMatchObject({ userId: ghost, claimerId: s.sam.id });
		expect(await extra(s.ids.ginaLoose)).toBeUndefined();

		// Olly's records still make sense, and he can still see what she bought.
		expect((await db.select().from(receivedGift).where(eq(receivedGift.id, s.noted)))[0].giverId).toBe(ghost);
		expect(await db.select().from(receivedFrom).where(eq(receivedFrom.ownerId, s.olly.id))).toEqual([
			expect.objectContaining({ giverId: ghost })
		]);

		// Her own things are gone.
		expect(await db.select().from(list).where(eq(list.id, s.ginaList.id))).toEqual([]);
		expect(await db.select().from(item).where(eq(item.id, s.ginaItem.id))).toEqual([]);
		// The placeholder can't be signed in to or emailed; her address is free to use again.
		const [g] = await db.select().from(user).where(eq(user.id, ghost));
		expect(g.email).toMatch(/@deleted\.invalid$/);
		await expect(createUser({ email: s.gina.email })).resolves.toBeTruthy();
	});

	it('giving presents up: they go back on the list for someone else to get', async () => {
		const s = await scene();
		await deleteAccount(s.gina, false);
		expect(await claimsOn(s.scarf.id)).toEqual([]);
		expect(await claimsOn(s.book.id)).toEqual([]);
		expect(await extra(s.ids.samIdea)).toMatchObject({ userId: s.sam.id, claimerId: null, status: null });
		expect(await extra(s.ids.ginaGot)).toBeUndefined();
		// Sam is still getting the hat Gina thought of.
		const hat = await extra(s.ids.ginaIdeaSamGets);
		expect(hat).toMatchObject({ claimerId: s.sam.id });
		expect(await nameOf(hat.userId)).toBe(DELETED_NAME);
		// Olly's note of the socks she gave him stays.
		expect(await db.select().from(receivedGift).where(eq(receivedGift.id, s.noted))).toHaveLength(1);
	});

	it('hands groups and Secret Santas she runs to someone else, and removes ones nobody else is in', async () => {
		const gina = await createUser();
		const ann = await createUser();
		const shared = await createGroup(gina.id, 'Family');
		const [sharedRow] = await db.select().from(friendGroup).where(eq(friendGroup.id, shared));
		await joinGroup(sharedRow, ann.id);
		const alone = await createGroup(gina.id, 'Just me');

		const exchange = await createSanta(gina);
		await addSantaMember(exchange, gina);
		await addSantaMember(exchange, ann);
		const solo = await createSanta(gina);
		await addSantaMember(solo, gina);

		await deleteAccount(gina, true);
		expect((await db.select().from(friendGroup).where(eq(friendGroup.id, shared)))[0].ownerId).toBe(ann.id);
		expect(await db.select().from(friendGroup).where(eq(friendGroup.id, alone))).toEqual([]);
		expect((await db.select().from(santa).where(eq(santa.id, exchange.id)))[0].ownerId).toBe(ann.id);
		expect(await db.select().from(santa).where(eq(santa.id, solo.id))).toEqual([]);
		expect(await db.select().from(list).where(eq(list.santaId, solo.id))).toEqual([]);
	});

	it('signs her out everywhere', async () => {
		const gina = await createUser();
		await db.insert(session).values({ id: newId(), token: newId(), userId: gina.id, expiresAt: new Date(Date.now() + 3600_000), updatedAt: new Date() });
		await deleteAccount(gina, true);
		expect(await db.select().from(session).where(eq(session.userId, gina.id))).toEqual([]);
	});
});

describe('/account deleteAccount action', () => {
	const ev = (me: TestUser, form: Record<string, string>, confirmed = true) =>
		fakeEvent({ user: me, path: '/account', form, confirmed });

	it('needs a choice about presents she is getting, and a yes', async () => {
		const s = await scene();
		expect(await outcome(() => actions.deleteAccount(ev(s.gina, {})))).toMatchObject({ kind: 'fail', status: 400 });
		expect(await outcome(() => actions.deleteAccount(ev(s.gina, { presents: 'keep' }, false)))).toEqual({
			kind: 'fail',
			status: 400,
			data: { confirmError: NOT_CONFIRMED }
		});
		expect(await nameOf(s.gina.id)).toBe('Gina Giver');

		const done = fakeEvent({ user: s.gina, path: '/account', form: { presents: 'release' }, cookies: { 'better-auth.session_token': 'x' } });
		expect(await outcome(() => actions.deleteAccount(done))).toEqual({ kind: 'redirect', status: 303, location: '/goodbye' });
		expect(done.cookies.get('better-auth.session_token')).toBeUndefined();
		expect(await claimsOn(s.scarf.id)).toEqual([]);
	});

	it('someone getting nothing for anyone just confirms', async () => {
		const me = await createUser();
		expect((await ok<any>(() => load(fakeEvent({ user: me, path: '/account' })))).summary).toEqual({ lists: 0, items: 0, presents: 0 });
		expect(await outcome(() => actions.deleteAccount(ev(me, {})))).toMatchObject({ kind: 'redirect', location: '/goodbye' });
		expect(await nameOf(me.id)).toBeUndefined();
	});
});

describe('Download my data', () => {
	it('has her lists, items and presents, but never who reserved what on her own lists', async () => {
		const s = await scene();
		// Rita reserved something on Gina's list: Gina mustn't find out from the download.
		const rita = await createUser({ name: 'Rita Reserver' });
		await claim(s.ginaItem, rita, 'buying');
		const data = await exportAccount(s.gina.id, 'https://wrappy.test');
		expect(data.account).toMatchObject({ name: 'Gina Giver', email: s.gina.email });
		expect(data.lists.map((l) => l.title)).toEqual(['Gina birthday']);
		expect(data.items).toEqual([expect.objectContaining({ title: 'Kite', onLists: ['Gina birthday'] })]);
		expect(data.presentsImGiving.map((p) => p.title).sort()).toEqual(['Book', 'Candle', 'Gloves', 'Scarf']);
		expect(data.ideasIAdded.map((p) => p.title).sort()).toEqual(['Hat', 'Mug']);
		expect(JSON.stringify(data)).not.toContain('Rita Reserver');
	});

	it('is a JSON file, and only for someone signed in', async () => {
		const me = await createUser({ name: 'Dee' });
		const res = await exportGet(fakeEvent({ user: me, path: '/account/export' }));
		expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="wrappy-data-\d{4}-\d{2}-\d{2}\.json"$/);
		expect((await res.json()).account.name).toBe('Dee');
		expect(await outcome(() => exportGet(fakeEvent({ user: null, path: '/account/export' })))).toMatchObject({ kind: 'error', status: 401 });
	});
});

describe('/account find me by name', () => {
	const findable = async (id: string) => (await db.select({ f: user.findable }).from(user).where(eq(user.id, id)))[0].f;
	const save = async (me: TestUser, form: Record<string, string>) =>
		ok(() => (actions as any).profile(fakeEvent({ user: me, path: '/account', form: { name: me.name, ...form } })));

	it('is on by default, turns off when unticked, and an older form leaves it alone', async () => {
		const me = await createUser();
		expect(await findable(me.id)).toBe(true);
		await save(me, { findableField: '1' });
		expect(await findable(me.id)).toBe(false);
		await save(me, {});
		expect(await findable(me.id)).toBe(false);
		await save(me, { findableField: '1', findable: 'on' });
		expect(await findable(me.id)).toBe(true);
	});
});

