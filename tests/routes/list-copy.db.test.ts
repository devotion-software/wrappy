import { describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { item, itemClaim, itemImage, itemLink, itemList, list, listOccasion } from '#lib/server/db/schema';
import { newId } from '#lib/server/ids';
import { nextTitle, nextYearly } from '#lib/server/listCopy';
import { putObject, readLocal } from '#lib/server/storage';
import { load, actions } from '../../src/routes/(app)/lists/new/+page.server';
import { GET as listCalendar } from '../../src/routes/(app-public)/lists/[id]/calendar.ics/+server';
import { GET as santaCalendar } from '../../src/routes/(app)/santa/[id]/calendar.ics/+server';
import { addLink, addSantaMember, claim, createItem, createList, createSanta, createUser, markReceived, setDrawn, share, type TestUser } from '../helpers/fixtures';
import { fakeEvent, ok, outcome } from '../helpers/event';

describe('next dates and titles', () => {
	it('moves dates on a year at a time until they are still to come', () => {
		expect(nextYearly('2026-12-25', '2026-11-29')).toBe('2026-12-25');
		expect(nextYearly('2025-12-25', '2026-12-26')).toBe('2027-12-25');
		expect(nextYearly('2024-02-29', '2026-01-01')).toBe('2026-02-28');
	});
	it('bumps a year in the title', () => {
		expect(nextTitle('Christmas 2026')).toBe('Christmas 2027');
		expect(nextTitle('Birthday')).toBe('Birthday');
	});
});

/** Olly's Christmas 2025 list: Ann bought the scarf (and Olly has opened it), the kite is unclaimed. */
async function oldList() {
	const olly = await createUser({ name: 'Olly' });
	const ann = await createUser();
	const old = await createList(olly, { title: 'Christmas 2025', eventDate: '2025-12-25', visibility: 'public', description: 'Thanks all' });
	await db.insert(listOccasion).values({ id: newId(), listId: old.id, name: 'Christmas', occasionDate: '2025-12-25', openedAt: new Date() });
	const scarf = await createItem(olly, { title: 'Scarf' }, { lists: [old] });
	const kite = await createItem(olly, { title: 'Kite', price: '15.00', notes: 'Red', quantity: 2 }, { lists: [old] });
	const lamp = await createItem(olly, { title: 'Lamp' }, { lists: [old] });
	await share(old, ann);
	await claim(scarf, ann, 'bought');
	await markReceived(olly, ann);
	// Someone reserved the lamp last year but never said they bought it: Olly doesn't know.
	await claim(lamp, ann, 'buying');
	await addLink(kite, 'https://shop.example/kite');
	const imgId = newId();
	const key = `items/${kite.id}/${imgId}`;
	await putObject(`${key}-large.webp`, new Uint8Array([1, 2, 3]), 'image/webp');
	await putObject(`${key}-thumb.webp`, new Uint8Array([4, 5]), 'image/webp');
	await db.insert(itemImage).values({ id: imgId, itemId: kite.id, source: 'upload', storageKey: key, sortOrder: 1 });
	return { olly, ann, old, scarf, kite, lamp };
}

const ev = (me: TestUser, from: string | null, form?: Record<string, string | string[]>) =>
	fakeEvent({ user: me, path: from ? `/lists/new?from=${from}` : '/lists/new', form });

describe('start a new list from an old one', () => {
	it('suggests next year’s settings, and leaves out what has been received', async () => {
		const s = await oldList();
		const { copy } = await ok<any>(() => load(ev(s.olly, s.old.id)));
		expect(copy.from).toEqual({ id: s.old.id, title: 'Christmas 2025' });
		expect(copy.values).toMatchObject({ description: 'Thanks all', visibility: 'public' });
		expect(copy.values.eventDate).toMatch(/-12-25$/);
		expect(copy.values.eventDate > '2025-12-25').toBe(true);
		expect(copy.values.title).toBe(`Christmas ${copy.values.eventDate.slice(0, 4)}`);
		expect(copy.occasions).toEqual([{ name: 'Christmas', date: copy.values.eventDate }]);
		expect(copy.items.map((i: any) => [i.title, i.received])).toEqual([
			['Scarf', true],
			['Kite', false],
			// Reserved but not revealed: Olly can't be told, so it's offered like any other.
			['Lamp', false]
		]);
	});

	it('makes fresh copies of the chosen items, with links and pictures, and nobody’s old reservation', async () => {
		const s = await oldList();
		const out = await outcome(() =>
			actions.default(ev(s.olly, s.old.id, { title: 'Christmas next', visibility: 'private', itemId: [s.kite.id, s.lamp.id] }))
		);
		expect(out).toMatchObject({ kind: 'redirect', status: 303 });
		const newId_ = (out as any).location.split('/').pop();
		const [nl] = await db.select().from(list).where(eq(list.id, newId_));
		expect(nl).toMatchObject({ title: 'Christmas next', ownerId: s.olly.id, visibility: 'private' });

		const onNew = await db.select({ item }).from(itemList).innerJoin(item, eq(item.id, itemList.itemId)).where(eq(itemList.listId, nl.id));
		expect(onNew.map((r) => r.item.title).sort()).toEqual(['Kite', 'Lamp']);
		const kite = onNew.find((r) => r.item.title === 'Kite')!.item;
		expect(kite.id).not.toBe(s.kite.id);
		expect(kite).toMatchObject({ price: '15.00', notes: 'Red', quantity: 2 });
		const lamp = onNew.find((r) => r.item.title === 'Lamp')!.item;
		expect(await db.select().from(itemClaim).where(inArray(itemClaim.itemId, [kite.id, lamp.id]))).toEqual([]);

		expect((await db.select().from(itemLink).where(eq(itemLink.itemId, kite.id)))[0].url).toBe('https://shop.example/kite');
		const [img] = await db.select().from(itemImage).where(eq(itemImage.itemId, kite.id));
		expect(img.storageKey.startsWith(`items/${kite.id}/`)).toBe(true);
		expect([...(await readLocal(`${img.storageKey}-large.webp`))]).toEqual([1, 2, 3]);

		// The old list is untouched, and the occasion comes along on its next date, not opened.
		expect(await db.select().from(itemList).where(eq(itemList.listId, s.old.id))).toHaveLength(3);
		const [occ] = await db.select().from(listOccasion).where(eq(listOccasion.listId, nl.id));
		expect(occ).toMatchObject({ name: 'Christmas', openedAt: null });
		expect(nl.eventDate).toBe(occ.occasionDate);
	});

	it('ignores items that aren’t on the old list, and only works from your own non-Santa lists', async () => {
		const s = await oldList();
		const stray = await createItem(s.olly, { title: 'Not on it' });
		const out = await outcome(() => actions.default(ev(s.olly, s.old.id, { title: 'New', itemId: [stray.id] })));
		const id = (out as any).location.split('/').pop();
		expect(await db.select().from(itemList).where(eq(itemList.listId, id))).toEqual([]);

		expect(await outcome(() => load(ev(s.ann, s.old.id)))).toMatchObject({ kind: 'error', status: 404 });
		const santaOwner = await createUser();
		const sx = await createSanta(santaOwner);
		const santaList = await addSantaMember(sx, santaOwner);
		expect(await outcome(() => load(ev(santaOwner, santaList.id)))).toMatchObject({ kind: 'error', status: 404 });
		expect(await ok<any>(() => load(ev(s.olly, null)))).toEqual({ copy: null });
	});
});

describe('Add to calendar', () => {
	const get = (fn: any, user: TestUser | null, params: Record<string, string>, path: string) => fn(fakeEvent({ user, params, path }));

	it('a list gives each occasion, named for whoever is looking', async () => {
		const owner = await createUser({ name: 'Ann Rivers' });
		const l = await createList(owner, { title: 'Ann wishes', visibility: 'public' });
		const occ = newId();
		await db.insert(listOccasion).values({ id: occ, listId: l.id, name: 'Birthday', occasionDate: '2099-03-12' });
		const guest = await createUser();
		const asGuest = await (await get(listCalendar, guest, { id: l.id }, `/lists/${l.id}/calendar.ics`)).text();
		expect(asGuest).toContain('SUMMARY:Ann Rivers: Birthday');
		expect(asGuest).toContain(`UID:occasion-${occ}@wrappy.gift`);
		expect(asGuest).toContain('DTSTART;VALUE=DATE:20990312');
		const asOwner = await (await get(listCalendar, owner, { id: l.id }, `/lists/${l.id}/calendar.ics`)).text();
		expect(asOwner).toContain('SUMMARY:Birthday (Ann wishes)');
	});

	it('a list with just a date gives that; no date or no access is a 404', async () => {
		const owner = await createUser({ name: 'Bo' });
		const dated = await createList(owner, { title: 'Party', eventDate: '2099-06-01', visibility: 'public' });
		const res = await get(listCalendar, null, { id: dated.id }, `/lists/${dated.id}/calendar.ics`);
		expect(res.headers.get('content-type')).toMatch(/^text\/calendar/);
		expect(res.headers.get('content-disposition')).toBe('attachment; filename="party.ics"');
		expect(await res.text()).toContain('SUMMARY:Bo: Party');

		const undated = await createList(owner, { visibility: 'public' });
		expect(await outcome(() => get(listCalendar, null, { id: undated.id }, '/x'))).toMatchObject({ kind: 'error', status: 404 });
		const secret = await createList(owner, { eventDate: '2099-06-01' });
		const stranger = await createUser();
		expect(await outcome(() => get(listCalendar, stranger, { id: secret.id }, '/x'))).toMatchObject({ kind: 'error', status: 404 });
	});

	it('a Secret Santa gives the swap to its members, without saying who you’re buying for', async () => {
		const org = await createUser();
		const [a, b] = [await createUser({ name: 'Alex Member' }), await createUser({ name: 'Billie Member' })];
		const s = await createSanta(org, { name: 'Office', exchangeDate: '2099-12-20', priceLimit: '20.00' });
		for (const u of [org, a, b]) await addSantaMember(s, u);
		await setDrawn(s, [
			[a, b],
			[b, org],
			[org, a]
		]);
		const ics = await (await get(santaCalendar, a, { id: s.id }, `/santa/${s.id}/calendar.ics`)).text();
		expect(ics).toContain('SUMMARY:Secret Santa: Office');
		expect(ics).toContain('DTSTART;VALUE=DATE:20991220');
		expect(ics).not.toContain('Billie');
		const outsider = await createUser();
		expect(await outcome(() => get(santaCalendar, outsider, { id: s.id }, '/x'))).toMatchObject({ kind: 'error', status: 404 });
		const undated = await createSanta(org);
		expect(await outcome(() => get(santaCalendar, org, { id: undated.id }, '/x'))).toMatchObject({ kind: 'error', status: 404 });
	});
});
