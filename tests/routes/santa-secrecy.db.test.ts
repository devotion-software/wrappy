/**
 * Nobody can find out who their own Secret Santa is: not from who opened their Santa list, and
 * not by marking "received from" people in the exchange (which reveals their other bought wishes).
 */
import { describe, expect, it } from 'vitest';
import { load as listLoad } from '../../src/routes/(app-public)/lists/[id]/+page.server';
import { load as giftsLoad } from '../../src/routes/(app)/gifts/+page.server';
import { allReceived } from '#lib/server/gifts';
import { getListAccess } from '#lib/server/access';
import {
	addSantaMember,
	addToList,
	claim,
	createItem,
	createList,
	createSanta,
	createUser,
	markReceived,
	setDrawn
} from '../helpers/fixtures';
import { fakeEvent, ok } from '../helpers/event';

async function scene() {
	const org = await createUser({ name: 'Olive' });
	const a = await createUser({ name: 'Ann' });
	const b = await createUser({ name: 'Bob' });
	const c = await createUser({ name: 'Cat' });
	const s = await createSanta(org, { name: 'Office' });
	const la = await addSantaMember(s, a);
	await addSantaMember(s, b);
	await addSantaMember(s, c);
	// Bob is Ann's Santa.
	await setDrawn(s, [
		[b, a],
		[c, b],
		[a, c]
	]);
	return { a, b, c, la };
}

const cookies = { get: () => undefined, set: () => {}, delete: () => {}, getAll: () => [], serialize: () => '' };

describe('Secret Santa stays secret from the person drawn', () => {
	it("the owner of a Santa list isn't told who opened it", async () => {
		const { a, b, la } = await scene();
		// Bob opens Ann's Santa list (recording him as a viewer).
		expect(await getListAccess(la.id, { id: b.id, email: b.email }, cookies as any)).not.toBeNull();
		const data = await ok<any>(() =>
			(listLoad as any)(fakeEvent({ user: a, params: { id: la.id }, path: `/lists/${la.id}` }))
		);
		expect(data.owned.viewers).toEqual([]);
		expect(JSON.stringify(data)).not.toContain(b.id);
		expect(JSON.stringify(data)).not.toContain('Bob');
	});

	it('"received from" the Santa never reveals what they bought from the Santa list', async () => {
		const { a, b, la } = await scene();
		const wish = await createItem(a, { title: 'Scarf' });
		await addToList(la, wish);
		// The same item is also on Ann's birthday list.
		const bday = await createList(a, { title: 'Birthday' });
		await addToList(bday, wish);
		await claim(wish, b, 'bought');
		// Ann marks received from everyone in the exchange, hoping to spot her Santa.
		await markReceived(a, b);

		expect((await allReceived(a.id)).fromLists).toEqual([]);
		for (const l of [la, bday]) {
			const data = await ok<any>(() => (listLoad as any)(fakeEvent({ user: a, params: { id: l.id }, path: `/lists/${l.id}` })));
			expect(data.items[0].claims.others).toEqual([]);
			expect(JSON.stringify(data)).not.toContain('Bob');
		}
		const gifts = await ok<any>(() => (giftsLoad as any)(fakeEvent({ user: a, path: '/gifts' })));
		expect(JSON.stringify(gifts)).not.toContain('Scarf');
	});

	it('other bought presents from the same person are still revealed', async () => {
		const { a, c } = await scene();
		// Cat isn't Ann's Santa; her present from Ann's birthday list shows once received.
		const bday = await createList(a, { title: 'Birthday' });
		const wish = await createItem(a, { title: 'Book' });
		await addToList(bday, wish);
		await claim(wish, c, 'bought');
		await markReceived(a, c);
		expect((await allReceived(a.id)).fromLists.map((g) => g.title)).toEqual(['Book']);
	});
});
