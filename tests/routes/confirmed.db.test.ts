/**
 * Actions that delete or reveal something only run once the person has said yes on the page (the
 * `confirmed` field). A tap before the page's scripts load skips the question, and posts without
 * it: nothing must happen then.
 */
import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { friendGroup, giftContact, item, list, listExtra, listOccasion, receivedFrom, santa } from '#lib/server/db/schema';
import { createGroup } from '#lib/server/groups';
import { newId } from '#lib/server/ids';
import { NOT_CONFIRMED } from '#lib/server/confirmed';
import { actions as listActions } from '../../src/routes/(app-public)/lists/[id]/+page.server';
import { actions as itemActions } from '../../src/routes/(app)/items/[id]/+page.server';
import { actions as giftsActions } from '../../src/routes/(app)/gifts/+page.server';
import { actions as giverActions } from '../../src/routes/(app)/gifts/[giverId]/+page.server';
import { actions as santaActions } from '../../src/routes/(app)/santa/[id]/+page.server';
import { actions as groupActions } from '../../src/routes/(app)/groups/[id]/+page.server';
import { addSantaMember, claim, createContact, createItem, createList, createSanta, createUser, share, view } from '../helpers/fixtures';
import { fakeEvent, outcome } from '../helpers/event';

const refused = { kind: 'fail', status: 400, data: { confirmError: NOT_CONFIRMED } };

/** A POST as if tapped before the page loaded: no "yes" from the confirm dialog. */
const unconfirmed = (user: { id: string } & object, path: string, params: Record<string, string>, form: Record<string, string> = {}) =>
	fakeEvent({ user: user as never, path, params, form, confirmed: false });

async function addOccasion(listId: string) {
	const id = newId();
	await db.insert(listOccasion).values({ id, listId, name: 'Birthday', occasionDate: '2099-02-02' });
	return id;
}

describe('confirmation is required', () => {
	it('to delete a list', async () => {
		const owner = await createUser();
		const l = await createList(owner);
		expect(await outcome(() => listActions.deleteList(unconfirmed(owner, `/lists/${l.id}`, { id: l.id })))).toEqual(refused);
		expect(await db.select().from(list).where(eq(list.id, l.id))).toHaveLength(1);
	});

	it('to delete an item', async () => {
		const owner = await createUser();
		const it = await createItem(owner);
		expect(await outcome(() => itemActions.delete(unconfirmed(owner, `/items/${it.id}`, { id: it.id })))).toEqual(refused);
		expect(await db.select().from(item).where(eq(item.id, it.id))).toHaveLength(1);
	});

	it('to open an occasion, from the list or from Presents received', async () => {
		const owner = await createUser();
		const l = await createList(owner);
		const occ = await addOccasion(l.id);
		const form = { occasionId: occ };
		expect(await outcome(() => listActions.openOccasion(unconfirmed(owner, `/lists/${l.id}`, { id: l.id }, form)))).toEqual(refused);
		expect(await outcome(() => giftsActions.openOccasion(unconfirmed(owner, '/gifts', {}, form)))).toEqual(refused);
		const [o] = await db.select().from(listOccasion).where(eq(listOccasion.id, occ));
		expect(o.openedAt).toBeNull();
	});

	it('to mark presents received from someone, or from everyone', async () => {
		const owner = await createUser();
		const ann = await createUser();
		const l = await createList(owner);
		await share(l, ann);
		await view(l, ann);
		await claim(await createItem(owner, {}, { lists: [l] }), ann, 'bought');
		expect(await outcome(() => giftsActions.received(unconfirmed(owner, '/gifts', {}, { giverId: ann.id })))).toEqual(refused);
		expect(await outcome(() => giftsActions.receivedAll(unconfirmed(owner, '/gifts', {})))).toEqual(refused);
		expect(await db.select().from(receivedFrom).where(eq(receivedFrom.ownerId, owner.id))).toEqual([]);
	});

	it('to remove a contact', async () => {
		const owner = await createUser();
		const c = await createContact(owner);
		expect(await outcome(() => giverActions.deleteContact(unconfirmed(owner, `/gifts/${c.id}`, { giverId: c.id })))).toEqual(refused);
		expect(await db.select().from(giftContact).where(eq(giftContact.id, c.id))).toHaveLength(1);
	});

	it('to remove something added to someone else’s list', async () => {
		const owner = await createUser();
		const guest = await createUser();
		const l = await createList(owner, { visibility: 'public' });
		const id = newId();
		await db.insert(listExtra).values({ id, listId: l.id, userId: guest.id, title: 'Gloves' });
		expect(await outcome(() => listActions.removeExtra(unconfirmed(guest, `/lists/${l.id}`, { id: l.id }, { extraId: id })))).toEqual(refused);
		expect(await db.select().from(listExtra).where(eq(listExtra.id, id))).toHaveLength(1);
	});

	it('to draw, delete or leave a Secret Santa', async () => {
		const org = await createUser();
		const s = await createSanta(org);
		for (const u of [org, await createUser(), await createUser()]) await addSantaMember(s, u);
		const ev = () => unconfirmed(org, `/santa/${s.id}`, { id: s.id });
		expect(await outcome(() => santaActions.draw(ev()))).toEqual(refused);
		expect(await outcome(() => santaActions.deleteSanta(ev()))).toEqual(refused);
		expect(await outcome(() => santaActions.leave(ev()))).toEqual(refused);
		const [row] = await db.select().from(santa).where(eq(santa.id, s.id));
		expect(row.status).not.toBe('drawn');
	});

	it('to delete a group or make a new join link', async () => {
		const owner = await createUser();
		const id = await createGroup(owner.id, 'Family');
		const [before] = await db.select().from(friendGroup).where(eq(friendGroup.id, id));
		const ev = () => unconfirmed(owner, `/groups/${id}`, { id });
		expect(await outcome(() => groupActions.delete(ev()))).toEqual(refused);
		expect(await outcome(() => groupActions.resetLink(ev()))).toEqual(refused);
		const [after] = await db.select().from(friendGroup).where(eq(friendGroup.id, id));
		expect(after.joinToken).toBe(before.joinToken);
	});
});
