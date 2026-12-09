import { describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { giftBudget, item, itemClaim, listExtra, listOccasion, listShare } from '#lib/server/db/schema';
import { newId } from '#lib/server/ids';
import type { GivingPerson } from '#lib/server/giving';
import { load, actions } from '../../src/routes/(app)/giving/+page.server';
import { actions as listActions } from '../../src/routes/(app-public)/lists/[id]/+page.server';
import { addLink, claim, createItem, createList, createUser, markReceived, share, type TestUser } from '../helpers/fixtures';
import { fakeEvent, ok, outcome } from '../helpers/event';

const ev = (me: TestUser, form?: Record<string, string>) => fakeEvent({ user: me, path: '/giving', form });
const people = async (me: TestUser) => (await ok<{ people: GivingPerson[] }>(() => load(ev(me)))).people;

async function addOccasion(listId: string, name: string, date: string, opened = false) {
	const id = newId();
	await db.insert(listOccasion).values({ id, listId, name, occasionDate: date, openedAt: opened ? new Date() : null });
	return id;
}

/** Me, giving to Ann (two lists) and Bob (one), with someone else's claim mixed in. */
async function scene() {
	const me = await createUser({ name: 'Me' });
	const ann = await createUser({ name: 'Ann' });
	const bob = await createUser({ name: 'Bob' });
	const other = await createUser({ name: 'Other' });
	const annXmas = await createList(ann, { title: 'Ann Christmas', eventDate: '2099-12-25' });
	const annBday = await createList(ann, { title: 'Ann birthday', eventDate: '2099-03-01' });
	const bobList = await createList(bob, { title: 'Bob list', eventDate: '2099-06-01' });
	for (const l of [annXmas, annBday, bobList]) await share(l, me);
	await share(annXmas, other);

	const scarf = await createItem(ann, { title: 'Scarf', price: '20.00' }, { lists: [annXmas] });
	const book = await createItem(ann, { title: 'Book', price: '12.50' }, { lists: [annBday] });
	const lamp = await createItem(ann, { title: 'Lamp', price: '40.00' }, { lists: [annXmas] });
	const kite = await createItem(bob, { title: 'Kite' }, { lists: [bobList] });
	await addLink(scarf, 'https://www.shop.example/scarf');
	await claim(scarf, me, 'buying');
	await claim(book, me, 'bought');
	await claim(lamp, other, 'buying');
	await claim(kite, me, 'buying');
	return { me, ann, bob, other, annXmas, annBday, bobList, scarf, book, lamp, kite };
}

describe('/giving load', () => {
	it('is empty when I’m not getting anything', async () => {
		expect(await people(await createUser())).toEqual([]);
	});

	it('groups my presents by person and list, soonest first, with what I’ve spent', async () => {
		const s = await scene();
		const list = await people(s.me);
		expect(list.map((p) => p.name)).toEqual(['Ann', 'Bob']);
		const ann = list[0];
		expect(ann.next).toBe('2099-03-01');
		expect(ann.groups.map((g) => [g.name, g.date, g.presents.map((x) => x.title)])).toEqual([
			['Ann birthday', '2099-03-01', ['Book']],
			['Ann Christmas', '2099-12-25', ['Scarf']]
		]);
		// Someone else's reservation (the lamp) is never on my page.
		expect(ann.spent).toEqual([{ currency: 'GBP', amount: '32.50' }]);
		expect(ann.unpriced).toBe(0);
		const scarf = ann.groups[1].presents[0];
		expect(scarf).toMatchObject({ kind: 'item', status: 'buying', cost: '20.00', listId: s.annXmas.id, given: false });
		expect(scarf.link).toEqual({ url: 'https://www.shop.example/scarf', host: 'shop.example' });
		expect(list[1]).toMatchObject({ name: 'Bob', unpriced: 1, spent: [] });
	});

	it('counts only my share of a group gift', async () => {
		const me = await createUser();
		const ann = await createUser({ name: 'Ann' });
		const l = await createList(ann);
		await share(l, me);
		const bike = await createItem(ann, { title: 'Bike', price: '300.00', groupGift: true }, { lists: [l] });
		await db.insert(itemClaim).values({ itemId: bike.id, userId: me.id, status: 'buying', amount: '50.00' });
		const [p] = await people(me);
		expect(p.groups[0].presents[0]).toMatchObject({ cost: '50.00', group: { mine: '50.00', target: '300.00' } });
		expect(p.spent).toEqual([{ currency: 'GBP', amount: '50.00' }]);
	});

	it('marks bought presents given once the owner says they’re from me, but never reserved ones', async () => {
		const s = await scene();
		await markReceived(s.ann, s.me);
		const ann = (await people(s.me)).find((p) => p.name === 'Ann')!;
		const byTitle = Object.fromEntries(ann.groups.flatMap((g) => g.presents).map((x) => [x.title, x.given]));
		expect(byTitle).toEqual({ Book: true, Scarf: false });
		expect(ann.allGiven).toBe(false);
		// The birthday is all given, so the next date to plan for is Christmas.
		expect(ann.next).toBe('2099-12-25');
	});

	it('groups by occasion, and an opened occasion makes its bought presents given', async () => {
		const me = await createUser();
		const ann = await createUser({ name: 'Ann' });
		const l = await createList(ann, { title: 'Ann list' });
		await share(l, me);
		const bday = await addOccasion(l.id, 'Birthday', '2099-02-02', true);
		const xmas = await addOccasion(l.id, 'Christmas', '2099-12-25');
		const a = await createItem(ann, { title: 'A' }, { lists: [l] });
		const b = await createItem(ann, { title: 'B' }, { lists: [l] });
		await db.insert(itemClaim).values([
			{ itemId: a.id, userId: me.id, status: 'bought', occasionId: bday },
			{ itemId: b.id, userId: me.id, status: 'bought', occasionId: xmas }
		]);
		const [p] = await people(me);
		expect(p.groups.map((g) => [g.key, g.name, g.listId, g.presents.map((x) => [x.title, x.given])])).toEqual([
			[bday, 'Birthday', l.id, [['A', true]]],
			[xmas, 'Christmas', l.id, [['B', false]]]
		]);
	});

	it('puts people whose presents are all given last', async () => {
		const s = await scene();
		await db.update(itemClaim).set({ status: 'bought' }).where(eq(itemClaim.userId, s.me.id));
		await markReceived(s.ann, s.me);
		const list = await people(s.me);
		expect(list.map((p) => [p.name, p.allGiven])).toEqual([
			['Bob', false],
			['Ann', true]
		]);
	});

	it('still shows a present after its list stops being shared with me, with no link', async () => {
		const s = await scene();
		await db.delete(listShare).where(and(eq(listShare.listId, s.bobList.id), eq(listShare.email, s.me.email)));
		const bob = (await people(s.me)).find((p) => p.name === 'Bob')!;
		expect(bob.groups).toHaveLength(1);
		expect(bob.groups[0]).toMatchObject({ key: 'none', name: null, listId: null });
		expect(bob.groups[0].presents[0]).toMatchObject({ title: 'Kite', listId: null });
	});

	it('leaves out items their owner archived', async () => {
		const s = await scene();
		await db.update(item).set({ archivedAt: new Date() }).where(eq(item.id, s.kite.id));
		expect((await people(s.me)).map((p) => p.name)).toEqual(['Ann']);
	});

	it('includes ideas I’m getting, but not ones I only suggested', async () => {
		const me = await createUser();
		const ann = await createUser({ name: 'Ann' });
		const l = await createList(ann, { title: 'Ann list' });
		await share(l, me);
		await db.insert(listExtra).values([
			{ id: newId(), listId: l.id, userId: me.id, title: 'Gloves', claimerId: me.id, status: 'buying' },
			{ id: newId(), listId: l.id, userId: me.id, title: 'Just an idea' }
		]);
		const [p] = await people(me);
		expect(p.groups[0].presents.map((x) => [x.kind, x.title, x.cost, x.listId])).toEqual([['idea', 'Gloves', null, l.id]]);
		expect(p.unpriced).toBe(1);
	});
});

describe('/giving private idea prices', () => {
	it('counts the price I noted on an idea I added, but not one someone else added', async () => {
		const me = await createUser();
		const sam = await createUser();
		const ann = await createUser({ name: 'Ann' });
		const l = await createList(ann, { title: 'Ann list' });
		await share(l, me);
		await db.insert(listExtra).values([
			{ id: newId(), listId: l.id, userId: me.id, title: 'Gloves', price: '12.50', currency: 'GBP', claimerId: me.id, status: 'buying' },
			{ id: newId(), listId: l.id, userId: sam.id, title: 'Hat', price: '99.00', currency: 'GBP', claimerId: me.id, status: 'buying' }
		]);
		const [p] = await people(me);
		const byTitle = Object.fromEntries(p.groups[0].presents.map((x) => [x.title, x.cost]));
		expect(byTitle).toEqual({ Gloves: '12.50', Hat: null });
		expect(p.spent).toEqual([{ currency: 'GBP', amount: '12.50' }]);
		expect(p.unpriced).toBe(1);
	});
});

describe('/giving setBudget', () => {
	it('sets, changes and clears a budget for someone I’m getting presents for', async () => {
		const s = await scene();
		const ann = s.ann.id;
		await ok(() => actions.setBudget(ev(s.me, { recipientId: ann, amount: '£60', currency: 'GBP' })));
		expect((await people(s.me))[0].budget).toEqual({ amount: '60.00', currency: 'GBP' });
		await ok(() => actions.setBudget(ev(s.me, { recipientId: ann, amount: '75,50', currency: 'EUR' })));
		expect((await people(s.me))[0].budget).toEqual({ amount: '75.50', currency: 'EUR' });
		await ok(() => actions.setBudget(ev(s.me, { recipientId: ann, amount: '' })));
		expect((await people(s.me))[0].budget).toBeNull();
	});

	it('rejects someone I’m not getting anything for, and amounts that aren’t money', async () => {
		const s = await scene();
		const stranger = await createUser();
		expect(await outcome(() => actions.setBudget(ev(s.me, { recipientId: stranger.id, amount: '10' })))).toMatchObject({
			kind: 'fail',
			status: 400
		});
		expect(await outcome(() => actions.setBudget(ev(s.me, { recipientId: s.ann.id, amount: 'lots' })))).toMatchObject({
			kind: 'fail',
			status: 400
		});
		expect(await db.select().from(giftBudget).where(eq(giftBudget.userId, s.me.id))).toEqual([]);
	});
});

describe('/giving actions on the list', () => {
	it('marking bought from this page goes through the list’s own action', async () => {
		const s = await scene();
		const lev = fakeEvent({ user: s.me, path: `/lists/${s.annXmas.id}`, params: { id: s.annXmas.id }, form: { itemId: s.scarf.id } });
		await ok(() => listActions.bought(lev));
		const scarf = (await people(s.me))[0].groups[1].presents[0];
		expect(scarf).toMatchObject({ title: 'Scarf', status: 'bought' });
	});
});
