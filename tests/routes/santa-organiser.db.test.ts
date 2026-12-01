import { beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { santaInvite, santaMember, user } from '#lib/server/db/schema';
import { addSantaMember, createSanta, createUser, setDrawn, uniq, type TestUser } from '../helpers/fixtures';
import { fakeEvent, ok, outcome } from '../helpers/event';
import { addFriend } from '#lib/server/friends';
import { joinSanta, myInvites, getSanta } from '#lib/server/santa';

const mail = vi.hoisted(() => ({ invite: vi.fn(), added: vi.fn() }));
vi.mock('#lib/server/email', () => ({
	sendSantaInviteEmail: async (o: unknown) => mail.invite(o),
	sendSantaAddedEmail: async (o: unknown) => mail.added(o),
	sendSantaAssignmentEmail: vi.fn(),
	sendOtpEmail: vi.fn(),
	sendListInviteEmail: vi.fn()
}));

const { load, actions } = await import('../../src/routes/(app)/santa/[id]/+page.server');

beforeEach(() => {
	mail.invite.mockReset();
	mail.added.mockReset();
});

const ev = (me: TestUser, id: string, form?: Record<string, string>) => fakeEvent({ user: me, params: { id }, path: `/santa/${id}`, form });
const act = (me: TestUser, id: string, name: string, form: Record<string, string>) => outcome(() => (actions as any)[name](ev(me, id, form)));
const member = async (santaId: string, userId: string) =>
	(await db.select().from(santaMember).where(and(eq(santaMember.santaId, santaId), eq(santaMember.userId, userId))))[0];

describe('/santa/[id] invites', () => {
	it('invites a friend: emails the join link, lists them as invited, and joining clears it', async () => {
		const org = await createUser({ name: 'Olive' });
		const pal = await createUser({ name: 'Pal' });
		await addFriend(org.id, pal.id);
		const s = await createSanta(org, { name: 'Office' });

		const before = await ok<any>(() => load(ev(org, s.id)));
		expect(before.organiser.friends).toEqual([{ id: pal.id, name: 'Pal' }]);

		expect(await act(org, s.id, 'invite', { friendId: pal.id })).toEqual({ kind: 'ok', data: { invited: 'Pal' } });
		expect(mail.invite).toHaveBeenCalledWith(
			expect.objectContaining({ email: pal.email, organiserName: 'Olive', santaName: 'Office', url: expect.stringContaining(`/santa/join/${s.joinToken}`) })
		);
		expect((await ok<any>(() => load(ev(org, s.id)))).organiser.invites).toEqual([{ id: expect.any(String), label: 'Pal' }]);
		expect((await myInvites(pal.id, pal.email)).map((i) => i.id)).toEqual([s.id]);

		await joinSanta((await getSanta(s.id))!, pal.id);
		expect(await db.select().from(santaInvite).where(eq(santaInvite.santaId, s.id))).toEqual([]);
		expect(await myInvites(pal.id, pal.email)).toEqual([]);
	});

	it('invites by email without revealing whether they have an account', async () => {
		const org = await createUser();
		const someone = await createUser({ name: 'Secret Name' });
		const s = await createSanta(org);
		const res = await act(org, s.id, 'invite', { email: `  ${someone.email.toUpperCase()} ` });
		expect(res).toEqual({ kind: 'ok', data: { invited: someone.email } });
		expect((await ok<any>(() => load(ev(org, s.id)))).organiser.invites).toEqual([{ id: expect.any(String), label: someone.email }]);
		// Asking again re-sends rather than duplicating.
		await act(org, s.id, 'invite', { email: someone.email });
		expect(await db.select().from(santaInvite).where(eq(santaInvite.santaId, s.id))).toHaveLength(1);
		expect(mail.invite).toHaveBeenCalledTimes(2);

		const fresh = `new-${uniq()}@example.test`;
		await act(org, s.id, 'invite', { email: fresh });
		const cancel = (await ok<any>(() => load(ev(org, s.id)))).organiser.invites.find((i: any) => i.label === fresh);
		await act(org, s.id, 'cancelInvite', { inviteId: cancel.id });
		expect((await ok<any>(() => load(ev(org, s.id)))).organiser.invites.map((i: any) => i.label)).toEqual([someone.email]);
	});

	it('refuses bad emails, strangers by id, myself, people already in, and non-organisers', async () => {
		const org = await createUser();
		const stranger = await createUser();
		const s = await createSanta(org);
		const p = await createUser();
		await addSantaMember(s, p);
		expect(await act(org, s.id, 'invite', { email: 'nope' })).toMatchObject({ kind: 'fail', status: 400 });
		expect(await act(org, s.id, 'invite', { friendId: stranger.id })).toMatchObject({ kind: 'fail', data: { inviteError: 'Pick one of your friends.' } });
		expect(await act(org, s.id, 'invite', { email: org.email })).toMatchObject({ kind: 'fail', status: 400 });
		expect(await act(org, s.id, 'invite', { email: p.email })).toMatchObject({ kind: 'fail', status: 400 });
		expect(await act(p, s.id, 'invite', { email: `x-${uniq()}@example.test` })).toMatchObject({ kind: 'error', status: 403 });
		expect(mail.invite).not.toHaveBeenCalled();
	});
});

describe('/santa/[id] adding people', () => {
	it('adds someone new: makes their account, puts them in with a Santa list, and emails them', async () => {
		const org = await createUser({ name: 'Olive' });
		const s = await createSanta(org, { name: 'Family', requireAddress: true });
		const email = `gran-${uniq()}@example.test`;
		const res = await act(org, s.id, 'addPerson', { name: ' Grandma Jo ', email: email.toUpperCase(), address: '1 Holly Lane\nLeeds' });
		expect(res).toEqual({ kind: 'ok', data: { added: 'Grandma Jo' } });

		const [u] = await db.select().from(user).where(eq(user.email, email));
		expect(u).toMatchObject({ name: 'Grandma Jo', emailVerified: false });
		const m = await member(s.id, u.id);
		expect(m).toMatchObject({ address: '1 Holly Lane\nLeeds', addressByOrganiser: true });
		expect(m.listId).toBeTruthy();
		expect(mail.added).toHaveBeenCalledWith(expect.objectContaining({ email, organiserName: 'Olive', santaName: 'Family', newAccount: true }));

		// The organiser sees the address they typed.
		const data = await ok<any>(() => load(ev(org, s.id)));
		expect(data.organiser.typedAddresses).toEqual({ [u.id]: '1 Holly Lane\nLeeds' });
		expect(data.organiser.missingAddress).toEqual([]);
	});

	it('adds an existing account by email or a friend, without a new account', async () => {
		const org = await createUser();
		const known = await createUser({ name: 'Known' });
		const pal = await createUser({ name: 'Pal' });
		await addFriend(org.id, pal.id);
		const s = await createSanta(org);
		expect(await act(org, s.id, 'addPerson', { name: 'Whatever', email: known.email, address: '' })).toEqual({ kind: 'ok', data: { added: 'Known' } });
		expect(await act(org, s.id, 'addPerson', { friendId: pal.id })).toEqual({ kind: 'ok', data: { added: 'Pal' } });
		expect(mail.added).toHaveBeenCalledWith(expect.objectContaining({ email: known.email, newAccount: false }));
		expect((await db.select().from(user).where(eq(user.email, known.email))).length).toBe(1);
		// No address asked for: none stored even if typed.
		expect((await member(s.id, known.id)).address).toBeNull();
		// Adding again says they're already in.
		expect(await act(org, s.id, 'addPerson', { friendId: pal.id })).toMatchObject({ kind: 'fail', data: { addError: 'Pal is already taking part.' } });
	});

	it('shows people the organiser added as not joined until they open it themselves', async () => {
		const org = await createUser();
		const pal = await createUser({ name: 'Pal' });
		const self = await createUser({ name: 'Self' });
		await addFriend(org.id, pal.id);
		const s = await createSanta(org);
		await joinSanta(s, self.id);
		await act(org, s.id, 'addPerson', { friendId: pal.id });
		const joined = async () =>
			Object.fromEntries((await ok<any>(() => load(ev(org, s.id)))).members.map((m: any) => [m.name, m.joined]));
		expect(await joined()).toEqual({ Self: true, Pal: false });

		await ok(() => load(ev(pal, s.id)));
		expect(await joined()).toEqual({ Self: true, Pal: true });
	});

	it('needs a name and email for someone new, and only before the draw', async () => {
		const org = await createUser();
		const s = await createSanta(org);
		expect(await act(org, s.id, 'addPerson', { name: '', email: `a-${uniq()}@example.test` })).toMatchObject({ kind: 'fail', data: { addError: 'Enter their name.' } });
		expect(await act(org, s.id, 'addPerson', { name: 'Al', email: 'al' })).toMatchObject({ kind: 'fail', data: { addError: 'Enter a full email address.' } });
		const [a, b, c] = [await createUser(), await createUser(), await createUser()];
		for (const x of [a, b, c]) await addSantaMember(s, x);
		await setDrawn(s, [
			[a, b],
			[b, c],
			[c, a]
		]);
		expect(await act(org, s.id, 'addPerson', { name: 'Al', email: `al-${uniq()}@example.test` })).toMatchObject({ kind: 'error', status: 400 });
	});
});

describe('/santa/[id] organiser addresses', () => {
	it('fills a missing address, never sees or overwrites one the member gave, and the member can take over', async () => {
		const org = await createUser();
		const s = await createSanta(org, { requireAddress: true });
		const a = await createUser({ name: 'Ann' });
		const b = await createUser({ name: 'Bob' });
		await joinSanta(s, a.id, 'Ann’s own address');
		await joinSanta(s, b.id);

		let data = await ok<any>(() => load(ev(org, s.id)));
		expect(data.organiser.missingAddress).toEqual([b.id]);
		expect(JSON.stringify(data)).not.toContain('Ann’s own address');

		expect(await act(org, s.id, 'setMemberAddress', { userId: a.id, address: 'Overwrite' })).toMatchObject({ kind: 'fail', status: 400 });
		expect((await member(s.id, a.id)).address).toBe('Ann’s own address');

		expect(await act(org, s.id, 'setMemberAddress', { userId: b.id, address: 'Bob’s, typed by org' })).toEqual({ kind: 'ok', data: { memberAddressSaved: b.id } });
		data = await ok<any>(() => load(ev(org, s.id)));
		expect(data.organiser.missingAddress).toEqual([]);
		expect(data.organiser.typedAddresses).toEqual({ [b.id]: 'Bob’s, typed by org' });
		// The organiser can still change it while it's theirs.
		await act(org, s.id, 'setMemberAddress', { userId: b.id, address: 'Fixed' });
		expect((await member(s.id, b.id)).address).toBe('Fixed');

		// Bob saves his own: it's his now, and the organiser no longer sees it.
		expect(await act(b, s.id, 'saveAddress', { address: 'Bob’s real one' })).toMatchObject({ kind: 'ok' });
		expect(await member(s.id, b.id)).toMatchObject({ address: 'Bob’s real one', addressByOrganiser: false });
		data = await ok<any>(() => load(ev(org, s.id)));
		expect(data.organiser.typedAddresses).toEqual({});
		expect(JSON.stringify(data)).not.toContain('Bob’s real one');
	});

	it('only the organiser, and only when the exchange asks for addresses', async () => {
		const org = await createUser();
		const s = await createSanta(org);
		const a = await createUser();
		await addSantaMember(s, a);
		expect(await act(org, s.id, 'setMemberAddress', { userId: a.id, address: 'x' })).toMatchObject({ kind: 'error', status: 400 });
		const s2 = await createSanta(org, { requireAddress: true });
		await addSantaMember(s2, a);
		expect(await act(a, s2.id, 'setMemberAddress', { userId: a.id, address: 'x' })).toMatchObject({ kind: 'error', status: 403 });
	});
});
