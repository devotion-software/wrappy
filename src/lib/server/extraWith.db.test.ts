import { describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db } from './db';
import { listExtra, listExtraWith } from './db/schema';
import { extraActions, loadExtras } from './extras';
import { allReceived } from './gifts';
import { loadGiving } from './giving';
import { deleteAccount } from './account';
import { createList, createUser, markReceived, share, type TestUser } from '../../../tests/helpers/fixtures';
import { fakeEvent, outcome } from '../../../tests/helpers/event';

const act = (name: keyof typeof extraActions, who: TestUser, listId: string, form: Record<string, string | string[]>) =>
	outcome(() => (extraActions[name] as any)(fakeEvent({ user: who, params: { id: listId }, form, path: `/lists/${listId}` })));

const withOf = async (extraId: string) =>
	(await db.select({ userId: listExtraWith.userId }).from(listExtraWith).where(eq(listExtraWith.extraId, extraId))).map((r) => r.userId);

/** Owner's list shared with Sam and Alex; Sam adds something they've already got. */
async function setup() {
	const [owner, sam, alex, stranger] = [
		await createUser({ name: 'Owner' }),
		await createUser({ name: 'Sam' }),
		await createUser({ name: 'Alex' }),
		await createUser({ name: 'Zed' })
	];
	const l = await createList(owner);
	await share(l, sam);
	await share(l, alex);
	expect(await act('addExtra', sam, l.id, { title: 'Gloves', as: 'got' })).toMatchObject({ kind: 'ok' });
	const [x] = await db.select().from(listExtra).where(eq(listExtra.listId, l.id));
	return { owner, sam, alex, stranger, l, x };
}

describe('things not on the list from more than one person', () => {
	it('lets whoever is getting it say who else it is from, and change it', async () => {
		const { sam, alex, stranger, l, x } = await setup();
		expect(await act('setExtraWith', alex, l.id, { extraId: x.id, userId: [sam.id] })).toMatchObject({ kind: 'fail' });
		expect(await act('setExtraWith', sam, l.id, { extraId: x.id, userId: [stranger.id] })).toMatchObject({ kind: 'fail' });
		expect(await act('setExtraWith', sam, l.id, { extraId: x.id, userId: [alex.id] })).toMatchObject({ kind: 'ok' });
		expect(await withOf(x.id)).toEqual([alex.id]);
		expect(await act('setExtraWith', sam, l.id, { extraId: x.id, userId: [] })).toMatchObject({ kind: 'ok' });
		expect(await withOf(x.id)).toEqual([]);
	});

	it('works on an idea someone claimed, and goes when they stop getting it', async () => {
		const { sam, alex, l } = await setup();
		await act('addExtra', alex, l.id, { title: 'Hat', as: 'idea' });
		const [hat] = await db.select().from(listExtra).where(and(eq(listExtra.listId, l.id), eq(listExtra.title, 'Hat')));
		expect(await act('claimExtra', sam, l.id, { extraId: hat.id })).toMatchObject({ kind: 'ok' });
		await act('setExtraWith', sam, l.id, { extraId: hat.id, userId: [alex.id] });
		expect(await withOf(hat.id)).toEqual([alex.id]);
		await act('unclaimExtra', sam, l.id, { extraId: hat.id });
		expect(await withOf(hat.id)).toEqual([]);
	});

	it('tells the co-giver, and reveals it to the owner as from both when either is received from', async () => {
		const { owner, sam, alex, l, x } = await setup();
		await act('setExtraWith', sam, l.id, { extraId: x.id, userId: [alex.id] });

		expect((await loadExtras(l, sam.id))[0].claim).toMatchObject({ mine: true, with: [{ id: alex.id, name: 'Alex' }] });
		expect((await loadExtras(l, alex.id))[0].claim).toMatchObject({ mine: false, withYou: true, byName: 'Sam', status: 'bought' });
		const giving = await loadGiving({ id: alex.id, email: alex.email });
		expect(giving[0].groups[0].presents[0]).toMatchObject({ kind: 'idea', by: 'Sam', given: false });

		expect((await allReceived(owner.id)).extras).toEqual([]);
		await markReceived(owner, alex);
		expect((await allReceived(owner.id)).extras).toMatchObject([{ giverId: sam.id, alsoFrom: [{ id: alex.id, name: 'Alex' }] }]);
		expect((await loadGiving({ id: sam.id, email: sam.email }))[0].groups[0].presents[0]).toMatchObject({ with: ['Alex'], given: true });
	});

	it('names everyone it is from to other guests who can see them', async () => {
		const { owner, sam, alex, l, x } = await setup();
		const ann = await createUser({ name: 'Ann' });
		await share(l, ann);
		await act('setExtraWith', sam, l.id, { extraId: x.id, userId: [alex.id] });
		expect((await loadExtras(l, ann.id))[0].claim).toMatchObject({ mine: false, byName: 'Sam & Alex' });
		expect(await loadExtras(l, owner.id)).toEqual([]);
	});

	it("clears who else it was from when the claimer's account goes and their presents go back", async () => {
		const { sam, alex, l } = await setup();
		await act('addExtra', alex, l.id, { title: 'Hat', as: 'idea' });
		const [hat] = await db.select().from(listExtra).where(and(eq(listExtra.listId, l.id), eq(listExtra.title, 'Hat')));
		await act('claimExtra', sam, l.id, { extraId: hat.id });
		await act('setExtraWith', sam, l.id, { extraId: hat.id, userId: [alex.id] });
		await deleteAccount({ id: sam.id, email: sam.email }, false);
		expect(await withOf(hat.id)).toEqual([]);
	});
});
