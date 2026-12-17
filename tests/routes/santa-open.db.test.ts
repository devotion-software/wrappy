import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { santaMember } from '#lib/server/db/schema';
import { addSantaMember, createSanta, createUser, setDrawn, type TestUser } from '../helpers/fixtures';
import { fakeEvent, ok, outcome } from '../helpers/event';
import { load, actions } from '../../src/routes/(app)/santa/[id]/open/+page.server';

const ev = (me: TestUser, id: string, form?: Record<string, string>) => fakeEvent({ user: me, params: { id }, path: `/santa/${id}/open`, form });
const view = (me: TestUser, id: string) => ok<any>(() => (load as any)(ev(me, id)));
const act = (name: keyof typeof actions, me: TestUser, id: string, form: Record<string, string> = {}) =>
	outcome(() => (actions[name] as any)(ev(me, id, form)));

/** Olive organises; Bob is Ann's Santa, Cat is Bob's, Ann is Cat's. */
async function scene(drawn = true) {
	const org = await createUser({ name: 'Olive' });
	const a = await createUser({ name: 'Ann' });
	const b = await createUser({ name: 'Bob' });
	const c = await createUser({ name: 'Cat' });
	const s = await createSanta(org, { name: 'Office' });
	for (const u of [a, b, c]) await addSantaMember(s, u);
	if (drawn)
		await setDrawn(s, [
			[b, a],
			[c, b],
			[a, c]
		]);
	return { org, a, b, c, s };
}

describe('/santa/[id]/open', () => {
	it('is open to admins too', async () => {
		const { a, b, s } = await scene();
		await db.update(santaMember).set({ isAdmin: true }).where(eq(santaMember.userId, a.id));
		expect((await view(a, s.id)).people).toHaveLength(3);
		expect(await outcome(() => (load as any)(ev(b, s.id)))).toMatchObject({ kind: 'error', status: 404 });
	});

	it('is only for the organiser', async () => {
		const { a, s } = await scene();
		const stranger = await createUser();
		expect(await outcome(() => (load as any)(ev(a, s.id)))).toMatchObject({ kind: 'error', status: 404 });
		expect(await outcome(() => (load as any)(ev(stranger, s.id)))).toMatchObject({ kind: 'error', status: 404 });
		expect(await act('opened', a, s.id, { userId: a.id })).toMatchObject({ kind: 'error', status: 404 });
		expect(await act('reveal', a, s.id, { reveal: 'on' })).toMatchObject({ kind: 'error', status: 404 });
	});

	it('waits for names to be drawn', async () => {
		const { org, a, s } = await scene(false);
		expect(await view(org, s.id)).toMatchObject({ santa: { drawn: false }, people: [] });
		expect(await act('opened', org, s.id, { userId: a.id })).toMatchObject({ kind: 'error', status: 400 });
	});

	it('ticks people off and back, and starts again', async () => {
		const { org, a, b, s } = await scene();
		expect((await view(org, s.id)).people.map((p: any) => [p.name, p.opened])).toEqual([
			['Ann', false],
			['Bob', false],
			['Cat', false]
		]);
		expect((await act('opened', org, s.id, { userId: a.id })).kind).toBe('ok');
		expect((await act('opened', org, s.id, { userId: b.id })).kind).toBe('ok');
		expect((await view(org, s.id)).people.filter((p: any) => p.opened).map((p: any) => p.name)).toEqual(['Ann', 'Bob']);
		await act('unopened', org, s.id, { userId: b.id });
		expect((await view(org, s.id)).people.filter((p: any) => p.opened).map((p: any) => p.name)).toEqual(['Ann']);
		expect(await act('reset', org, s.id)).toMatchObject({ kind: 'ok' });
		expect((await view(org, s.id)).people.every((p: any) => !p.opened)).toBe(true);
		// Someone outside the exchange can't be ticked.
		expect(await act('opened', org, s.id, { userId: org.id })).toMatchObject({ kind: 'fail' });
	});

	it('never sends who anyone’s Santa is, unless the organiser chose to and their present is opened', async () => {
		const { org, a, b, c, s } = await scene();
		await act('opened', org, s.id, { userId: a.id });
		// Off by default: nothing, even for opened presents.
		const off = await view(org, s.id);
		expect(off.santa.reveal).toBe(false);
		expect(off.people.every((p: any) => p.from === null)).toBe(true);
		expect(JSON.stringify(off)).not.toMatch(/assigned|santaOf|giver/i);

		expect((await act('reveal', org, s.id, { reveal: 'on' })).kind).toBe('ok');
		const on = await view(org, s.id);
		expect(on.santa.reveal).toBe(true);
		expect(on.people.map((p: any) => [p.name, p.from])).toEqual([
			['Ann', 'Bob'],
			['Bob', null],
			['Cat', null]
		]);
		// Cat (Bob's Santa) and Ann (Cat's Santa) aren't given away by the unopened ones.
		expect(on.people.find((p: any) => p.id === b.id)).toEqual({ id: b.id, name: 'Bob', opened: false, from: null });
		expect(on.people.find((p: any) => p.id === c.id)).toEqual({ id: c.id, name: 'Cat', opened: false, from: null });

		await act('reveal', org, s.id, {});
		expect((await view(org, s.id)).people.every((p: any) => p.from === null)).toBe(true);
	});

	it('opening presents leaves the exchange itself alone', async () => {
		const { org, a, s } = await scene();
		await act('opened', org, s.id, { userId: a.id });
		const rows = await db.select().from(santaMember).where(eq(santaMember.santaId, s.id));
		expect(rows.filter((r) => r.assignedToId).length).toBe(3);
		expect(rows.find((r) => r.userId === a.id)!.openedAt).not.toBeNull();
	});
});
