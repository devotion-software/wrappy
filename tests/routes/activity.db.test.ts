import { describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { friendGroup, item, itemList, list, listShare, listViewer, santaMember, santaMessage } from '#lib/server/db/schema';
import { newId, newToken } from '#lib/server/ids';
import { activityFor, markSeen, newActivityCount, type Activity } from '#lib/server/activity';
import { load } from '../../src/routes/(app)/activity/+page.server';
import { addSantaMember, claim, createItem, createList, createSanta, createUser, setDrawn, share, view, type TestUser } from '../helpers/fixtures';
import { fakeEvent, ok } from '../helpers/event';

const ago = (mins: number) => new Date(Date.now() - mins * 60_000);
const kinds = (a: Activity[]) => a.map((e) => e.kind);

/** Ann's list, shared with Bob ten minutes ago. */
async function sharedList() {
	const ann = await createUser({ name: 'Ann Rivers' });
	const bob = await createUser({ name: 'Bob Stone' });
	const l = await createList(ann, { title: 'Ann turns 30' });
	const before = await createItem(ann, { title: 'Already there' }, { lists: [l] });
	await db.update(itemList).set({ addedAt: ago(60) }).where(eq(itemList.itemId, before.id));
	const shareId = await share(l, bob);
	await db.update(listShare).set({ createdAt: ago(10) }).where(eq(listShare.id, shareId));
	return { ann, bob, l, shareId };
}

describe('What’s new: other people’s lists', () => {
	it('says a list was shared, and what was added since, but not what was already there', async () => {
		const { bob, l } = await sharedList();
		const ann = { id: l.ownerId };
		for (const t of ['Kite', 'Scarf', 'Lamp', 'Hat']) await createItem(ann, { title: t }, { lists: [l] });
		const gone = await createItem(ann, { title: 'Archived one' }, { lists: [l] });
		await db.update(item).set({ archivedAt: new Date() }).where(eq(item.id, gone.id));

		const feed = await activityFor(bob);
		expect(kinds(feed)).toEqual(['items', 'shared']);
		expect(feed[0]).toMatchObject({ listId: l.id, ownerName: 'Ann Rivers', count: 4 });
		const titles = (feed[0] as Extract<Activity, { kind: 'items' }>).titles;
		expect(titles).toHaveLength(3);
		for (const t of titles) expect(['Kite', 'Scarf', 'Lamp', 'Hat']).toContain(t);
		expect(feed[1]).toMatchObject({ listId: l.id, listTitle: 'Ann turns 30', ownerName: 'Ann Rivers', groupName: null });
	});

	it('names the group a list came through', async () => {
		const { bob, l, shareId } = await sharedList();
		const g = newId();
		await db.insert(friendGroup).values({ id: g, ownerId: l.ownerId, name: 'Family', joinToken: newToken() });
		await db.update(listShare).set({ groupId: g }).where(eq(listShare.id, shareId));
		expect((await activityFor(bob))[0]).toMatchObject({ kind: 'shared', groupName: 'Family' });
	});

	it('counts public lists you’ve opened, from when you first opened them', async () => {
		const owner = await createUser({ name: 'Pat' });
		const me = await createUser();
		const l = await createList(owner, { visibility: 'public' });
		await view(l, me);
		await db.update(listViewer).set({ firstViewedAt: ago(5) }).where(eq(listViewer.listId, l.id));
		const old = await createItem(owner, {}, { lists: [l] });
		await db.update(itemList).set({ addedAt: ago(30) }).where(eq(itemList.itemId, old.id));
		await createItem(owner, { title: 'New thing' }, { lists: [l] });
		const feed = await activityFor(me);
		expect(feed).toHaveLength(1);
		expect(feed[0]).toMatchObject({ kind: 'items', titles: ['New thing'], count: 1 });
	});

	it('drops a list’s news when you can no longer see it', async () => {
		const { bob, l, shareId } = await sharedList();
		await createItem({ id: l.ownerId }, {}, { lists: [l] });
		expect(await activityFor(bob)).toHaveLength(2);

		await db.update(list).set({ archivedAt: new Date() }).where(eq(list.id, l.id));
		expect(await activityFor(bob)).toEqual([]);
		await db.update(list).set({ archivedAt: null }).where(eq(list.id, l.id));

		await db.delete(listShare).where(eq(listShare.id, shareId));
		expect(await activityFor(bob)).toEqual([]);

		// A secret link that has been turned off.
		await view(l, bob, true);
		await db.update(list).set({ shareToken: newToken() }).where(eq(list.id, l.id));
		await db.update(listViewer).set({ firstViewedAt: ago(1) }).where(eq(listViewer.listId, l.id));
		await createItem({ id: l.ownerId }, {}, { lists: [l] });
		expect(kinds(await activityFor(bob))).toEqual(['items']);
		await db.update(list).set({ shareToken: null }).where(eq(list.id, l.id));
		expect(await activityFor(bob)).toEqual([]);
	});

	it('leaves out anything older than 30 days', async () => {
		const { bob, l, shareId } = await sharedList();
		const longAgo = ago(31 * 24 * 60);
		await db.update(listShare).set({ createdAt: longAgo }).where(eq(listShare.id, shareId));
		await db.update(itemList).set({ addedAt: ago(31 * 24 * 60 - 1) }).where(eq(itemList.listId, l.id));
		expect(await activityFor(bob)).toEqual([]);
	});
});

describe('What’s new never gives away who is getting what', () => {
	it('the owner hears that a guest opened the list, and nothing about what they reserved or bought', async () => {
		const { ann, bob, l } = await sharedList();
		const cara = await createUser({ name: 'Cara Lee' });
		await share(l, cara);
		const [it] = await db.select().from(itemList).where(eq(itemList.listId, l.id));
		await view(l, bob);
		await view(l, cara);
		await claim({ id: it.itemId }, bob, 'bought');

		const feed = await activityFor(ann);
		expect(kinds(feed)).toEqual(['opened']);
		expect(feed[0]).toMatchObject({ listId: l.id, count: 2 });
		expect((feed[0] as Extract<Activity, { kind: 'opened' }>).names.sort()).toEqual(['Bob Stone', 'Cara Lee']);
		expect(JSON.stringify(feed)).not.toMatch(/claim|bought|reserv|buying/i);

		// Other guests don't hear about it either.
		expect(JSON.stringify(await activityFor(cara))).not.toMatch(/claim|bought|reserv|buying|Bob/i);
	});

	it('Secret Santa lists aren’t in it, even for the giver who can see one', async () => {
		const org = await createUser();
		const [a, b] = [await createUser(), await createUser()];
		const s = await createSanta(org);
		const aList = await addSantaMember(s, a);
		await addSantaMember(s, b);
		await setDrawn(s, [
			[a, b],
			[b, a]
		]);
		await view(aList, b);
		await createItem(a, {}, { lists: [aList] });
		expect(kinds(await activityFor(b))).toEqual(['drawn']);
		expect(kinds(await activityFor(a))).toEqual(['drawn']);
	});
});

describe('What’s new: Secret Santa', () => {
	async function drawn() {
		const org = await createUser({ name: 'Org' });
		const giver = await createUser({ name: 'Gill Giver' });
		const getter = await createUser({ name: 'Rob Recipient' });
		const s = await createSanta(org, { name: 'Office' });
		for (const u of [org, giver, getter]) await addSantaMember(s, u);
		await setDrawn(s, [
			[giver, getter],
			[getter, org],
			[org, giver]
		]);
		return { org, giver, getter, s };
	}
	let minute = 30;
	const note = (s: { id: string }, giver: TestUser, recipient: TestUser, fromGiver: boolean, body: string) =>
		db.insert(santaMessage).values({ id: newId(), santaId: s.id, giverId: giver.id, recipientId: recipient.id, fromGiver, body, createdAt: ago(minute--) });

	it('a note from your Santa stays anonymous; a reply from the person you’re buying for is named', async () => {
		const { giver, getter, s } = await drawn();
		await note(s, giver, getter, true, 'Any hints?');
		await note(s, giver, getter, true, 'Big or small?');
		await note(s, giver, getter, false, 'Socks please');

		const toGetter = (await activityFor(getter)).filter((e) => e.kind === 'message');
		expect(toGetter).toEqual([expect.objectContaining({ santaName: 'Office', from: null, count: 2, preview: 'Big or small?' })]);
		expect(JSON.stringify(await activityFor(getter))).not.toContain('Gill');

		const toGiver = (await activityFor(giver)).filter((e) => e.kind === 'message');
		expect(toGiver).toEqual([expect.objectContaining({ from: 'Rob Recipient', count: 1, preview: 'Socks please' })]);
	});

	it('everyone in it hears names were drawn; old notes don’t come back after a redraw', async () => {
		const { org, giver, getter, s } = await drawn();
		expect(kinds(await activityFor(org))).toEqual(['drawn']);
		await note(s, giver, getter, true, 'Hello');
		await db.update(santaMember).set({ assignedToId: org.id }).where(and(eq(santaMember.santaId, s.id), eq(santaMember.userId, giver.id)));
		expect(kinds(await activityFor(getter))).toEqual(['drawn']);
	});
});

describe('new since you last looked', () => {
	it('counts what’s new for the badge, and the page marks it all seen', async () => {
		const { bob, l } = await sharedList();
		expect(await newActivityCount(bob)).toBe(1);

		const page = await ok<any>(() => load(fakeEvent({ user: bob, path: '/activity' })));
		expect(page.entries.map((e: any) => [e.kind, e.isNew])).toEqual([['shared', true]]);
		expect(await newActivityCount(bob)).toBe(0);

		await createItem({ id: l.ownerId }, { title: 'Later' }, { lists: [l] });
		expect(await newActivityCount(bob)).toBe(1);
		const again = await ok<any>(() => load(fakeEvent({ user: bob, path: '/activity' })));
		expect(again.entries.map((e: any) => [e.kind, e.isNew])).toEqual([
			['items', true],
			['shared', false]
		]);
	});

	it('marking seen twice just moves the time on', async () => {
		const me = await createUser();
		await markSeen(me.id, ago(5));
		await markSeen(me.id);
		expect(await newActivityCount(me)).toBe(0);
	});
});
