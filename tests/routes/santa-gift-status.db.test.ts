import { describe, expect, it, vi } from 'vitest';
import { addSantaMember, createSanta, createUser, setDrawn, type TestUser } from '../helpers/fixtures';
import { fakeEvent, ok, outcome } from '../helpers/event';
import { load, actions } from '../../src/routes/(app)/santa/[id]/+page.server';

vi.mock('#lib/server/push', () => ({ sendPush: vi.fn(async () => 0) }));
const { sendPush } = await import('#lib/server/push');

const ev = (me: TestUser, id: string, form?: Record<string, string>) => fakeEvent({ user: me, params: { id }, path: `/santa/${id}`, form });
const view = (me: TestUser, id: string) => ok<any>(() => (load as any)(ev(me, id)));
const act = (name: 'giftSent' | 'giftReceived', me: TestUser, id: string, on: boolean) =>
	outcome(() => (actions[name] as any)(ev(me, id, { on: on ? '1' : '0' })));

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

describe('Secret Santa present sent / received', () => {
	it('needs names drawn', async () => {
		const { a, s } = await scene(false);
		expect(await act('giftSent', a, s.id, true)).toMatchObject({ kind: 'error', status: 400 });
		expect(await act('giftReceived', a, s.id, true)).toMatchObject({ kind: 'error', status: 400 });
		expect((await view(a, s.id)).me.gift).toBeNull();
	});

	it('the Santa marks it sent, the person they drew marks it received, and both can undo', async () => {
		const { org, a, b, s } = await scene();
		vi.mocked(sendPush).mockClear();
		expect(await act('giftSent', b, s.id, true)).toMatchObject({ kind: 'ok' });
		expect((await view(a, s.id)).me.gift).toEqual({ sent: true, received: false });
		expect((await view(b, s.id)).recipient).toMatchObject({ giftSent: true, giftReceived: false });
		// Ann is told her Santa sent it, without who.
		expect(vi.mocked(sendPush).mock.calls[0][0]).toEqual([a.id]);
		expect(JSON.stringify(vi.mocked(sendPush).mock.calls[0][1])).not.toContain('Bob');

		// Ticking again doesn't notify twice.
		await act('giftSent', b, s.id, true);
		expect(vi.mocked(sendPush)).toHaveBeenCalledTimes(1);

		expect(await act('giftReceived', a, s.id, true)).toMatchObject({ kind: 'ok' });
		expect((await view(b, s.id)).recipient).toMatchObject({ giftSent: true, giftReceived: true });
		expect(vi.mocked(sendPush).mock.calls[1][0]).toEqual([b.id]);

		// The organiser sees each person's present, not who sent it.
		const members = (await view(org, s.id)).members.map((m: any) => [m.name, m.giftSent, m.giftReceived]);
		expect(members).toEqual([
			['Ann', true, true],
			['Bob', false, false],
			['Cat', false, false]
		]);

		await act('giftReceived', a, s.id, false);
		await act('giftSent', b, s.id, false);
		expect((await view(a, s.id)).me.gift).toEqual({ sent: false, received: false });
	});

	it("other members don't see anyone else's present status", async () => {
		const { a, b, c, s } = await scene();
		await act('giftSent', b, s.id, true);
		expect((await view(c, s.id)).members.every((m: any) => !m.giftSent && !m.giftReceived)).toBe(true);
		// Cat's own present (from Ann) is untouched.
		expect((await view(c, s.id)).me.gift).toEqual({ sent: false, received: false });
		expect((await view(a, s.id)).recipient).toMatchObject({ giftSent: false });
	});

	it("can't be marked received until the Santa says it's sent", async () => {
		const { a, b, s } = await scene();
		expect(await act('giftReceived', a, s.id, true)).toMatchObject({ kind: 'error', status: 400 });
		expect((await view(b, s.id)).recipient).toMatchObject({ giftSent: false, giftReceived: false });
		await act('giftSent', b, s.id, true);
		expect(await act('giftReceived', a, s.id, true)).toMatchObject({ kind: 'ok' });
		// If the Santa unticks sent afterwards, received stays and can still be undone.
		await act('giftSent', b, s.id, false);
		expect((await view(a, s.id)).me.gift).toEqual({ sent: false, received: true });
		expect(await act('giftReceived', a, s.id, false)).toMatchObject({ kind: 'ok' });
	});

	it('the organiser who isn’t playing can’t mark presents', async () => {
		const { org, s } = await scene();
		expect(await act('giftSent', org, s.id, true)).toMatchObject({ kind: 'error', status: 400 });
		expect(await act('giftReceived', org, s.id, true)).toMatchObject({ kind: 'error', status: 400 });
	});
});
