import { describe, expect, it } from 'vitest';
import { addSantaMember, createList, createSanta, createUser, share, uniq, view } from '../helpers/fixtures';
import { fakeEvent, ok } from '../helpers/event';
import { actions, load } from '../../src/routes/(app)/friends/+page.server';
import { db } from '#lib/server/db';
import { list, user } from '#lib/server/db/schema';
import { eq } from 'drizzle-orm';

const search = (me: any, q: string) => ok<any>(() => (load as any)(fakeEvent({ user: me, path: `/friends?q=${encodeURIComponent(q)}` })));

/** A user who shows up in search: has a username and a public list. */
async function findable(name: string, username: string, publicLists = 1) {
	const u = await createUser({ name, username });
	for (let i = 0; i < publicLists; i++) await createList(u, { visibility: 'public' });
	return u;
}

describe('/friends search', () => {
	it('does not search for fewer than 2 characters', async () => {
		const me = await createUser();
		expect(await search(me, ' a ')).toMatchObject({ q: 'a', results: [] });
		expect(await search(me, '')).toMatchObject({ q: '', results: [] });
	});

	it('matches username prefixes and name substrings, counting public lists', async () => {
		const tag = uniq();
		const me = await createUser();
		const byName = await findable(`Anna ${tag} Smith`, `an${uniq()}`, 2);
		const byUser = await findable(`Bob Jones`, `${tag}bob`);
		const res = await search(me, tag);
		expect(res.results).toEqual([
			{ id: byName.id, name: byName.name, username: byName.username, lists: 2, isFriend: false },
			{ id: byUser.id, name: 'Bob Jones', username: byUser.username, lists: 1, isFriend: false }
		]);
		// Usernames match only as a prefix; "@" is ignored.
		expect((await search(me, `@${tag}`)).results.map((r: any) => r.username)).toContain(byUser.username);
		expect((await search(me, `bob${tag}`)).results).toEqual([]);
	});

	it('is case-insensitive', async () => {
		const tag = uniq();
		const me = await createUser();
		await findable(`Case ${tag}`, `cs${uniq()}`);
		expect((await search(me, tag.toUpperCase())).results).toHaveLength(1);
	});

	it('excludes me, but finds people without a username or public lists', async () => {
		const tag = uniq();
		const me = await findable(`Me ${tag}`, `me${uniq()}`);
		const noHandle = await createUser({ name: `NoHandle ${tag}` });
		const privateOnly = await createUser({ name: `Private ${tag}`, username: `pv${uniq()}` });
		await createList(privateOnly);
		const santaOnly = await createUser({ name: `Santa ${tag}`, username: `sn${uniq()}` });
		const sl = await addSantaMember(await createSanta(await createUser()), santaOnly);
		await db.update(list).set({ visibility: 'public' }).where(eq(list.id, sl.id));
		expect((await search(me, tag)).results).toEqual([
			{ id: noHandle.id, name: noHandle.name, username: null, lists: 0, isFriend: false },
			{ id: privateOnly.id, name: privateOnly.name, username: privateOnly.username, lists: 0, isFriend: false },
			// A Secret Santa list doesn't count as a public list.
			{ id: santaOnly.id, name: santaOnly.name, username: santaOnly.username, lists: 0, isFriend: false }
		]);
	});

	it('finds people by part of their name, every word anywhere in it', async () => {
		const tag = uniq();
		const me = await createUser();
		const jo = await createUser({ name: `Joanna ${tag}smith` });
		await createUser({ name: `Joanna ${tag}jones` });
		expect((await search(me, `jo ${tag}sm`)).results.map((r: any) => r.id)).toEqual([jo.id]);
		expect((await search(me, `${tag}SMITH joanna`)).results.map((r: any) => r.id)).toEqual([jo.id]);
		expect((await search(me, `Joanna ${tag}`)).results).toHaveLength(2);
	});

	it('finds anyone by their exact username, even with no public lists', async () => {
		const tag = uniq();
		const me = await createUser();
		const friend = await createUser({ name: `Quiet ${tag}`, username: `qt${tag}` });
		await createList(friend);
		const res = await search(me, `@QT${tag}`);
		expect(res.results).toEqual([{ id: friend.id, name: friend.name, username: friend.username, lists: 0, isFriend: false }]);
		expect((await search(me, `qt${tag}`)).results).toHaveLength(1);
		// Partial matches find them too.
		expect((await search(me, `qt${tag.slice(0, -1)}`)).results).toHaveLength(1);
		expect((await search(me, `Quiet ${tag}`)).results).toHaveLength(1);
	});

	it('leaves out people who opted out of name search, unless their exact username is typed', async () => {
		const tag = uniq();
		const me = await createUser();
		const hidden = await createUser({ name: `Hidden ${tag}`, username: `hd${tag}` });
		await createList(hidden, { visibility: 'public' });
		await db.update(user).set({ findable: false }).where(eq(user.id, hidden.id));
		expect((await search(me, `Hidden ${tag}`)).results).toEqual([]);
		expect((await search(me, `hd${tag.slice(0, -1)}`)).results).toEqual([]);
		expect((await search(me, `@hd${tag}`)).results.map((r: any) => r.id)).toEqual([hidden.id]);
	});

	it('puts names that start with what was typed before other matches, then people with public lists', async () => {
		const tag = uniq();
		const me = await createUser();
		const inside = await findable(`Aa x${tag}`, `in${uniq()}`);
		const starts = await createUser({ name: `${tag} Zz` });
		const quiet = await createUser({ name: `Ab x${tag}` });
		expect((await search(me, tag)).results.map((r: any) => r.id)).toEqual([starts.id, inside.id, quiet.id]);
	});

	it('puts an exact username match first', async () => {
		const tag = uniq();
		const me = await createUser();
		const exact = await findable(`Zed`, `ex${tag}`);
		const prefix = await findable(`Abe`, `ex${tag}2`);
		expect((await search(me, `ex${tag}`)).results.map((r: any) => r.username)).toEqual([exact.username, prefix.username]);
	});

	it('never matches by email address', async () => {
		const tag = uniq();
		const me = await createUser();
		await createUser({ name: 'Hidden Person', username: `hp${uniq()}`, email: `secret-${tag}@example.test` }).then((u) =>
			createList(u, { visibility: 'public' })
		);
		expect((await search(me, tag)).results).toEqual([]);
		expect((await search(me, `secret-${tag}@example.test`)).results).toEqual([]);
	});

	it('treats LIKE wildcards literally', async () => {
		const tag = uniq();
		const me = await createUser();
		await findable(`Wild ${tag}`, `w${tag}`);
		expect((await search(me, `_${tag.slice(1)}`)).results).toEqual([]);
		expect((await search(me, `%${tag.slice(1)}`)).results).toEqual([]);
		expect((await search(me, `w${tag.slice(0, 2)}%`)).results).toEqual([]);
		const pct = await findable(`100%${tag}`, `pc${uniq()}`);
		expect((await search(me, `0%${tag}`)).results.map((r: any) => r.username)).toEqual([pct.username]);
	});

	it('caps the query at 80 characters', async () => {
		const me = await createUser();
		expect((await search(me, 'x'.repeat(100))).q).toHaveLength(80);
	});
});

describe('/friends shared lists', () => {
	it('lists other people’s lists shared with me or opened by me', async () => {
		const me = await createUser();
		const friend = await createUser();
		const invited = await createList(friend, { title: 'Invited' });
		await share(invited, me);
		const opened = await createList(friend, { visibility: 'public', title: 'Opened' });
		await view(opened, me);
		await createList(friend, { title: 'Not mine to see' });
		const data = await search(me, '');
		expect(data.shared.map((l: any) => l.id).sort()).toEqual([invited.id, opened.id].sort());
		expect(data.shared.every((l: any) => l.ownerName === friend.name)).toBe(true);
	});
});

describe('/friends adding friends', () => {
	const act = (me: any, name: 'addFriend' | 'removeFriend', form: Record<string, string>) =>
		ok<any>(() => (actions as any)[name](fakeEvent({ user: me, path: '/friends', form })));

	it('adds from search without telling them, shows up in my friends, and removes', async () => {
		const tag = uniq();
		const me = await createUser();
		const pal = await findable(`Pal ${tag}`, `pal${tag}`);
		expect(await act(me, 'addFriend', { username: pal.username! })).toEqual({ friendAdded: pal.username });
		// Twice is fine.
		await act(me, 'addFriend', { username: `@${pal.username}` });

		const res = await search(me, tag);
		expect(res.results).toEqual([{ id: pal.id, name: pal.name, username: pal.username, lists: 1, isFriend: true }]);
		expect(res.friends).toEqual([{ id: pal.id, name: pal.name, username: pal.username }]);
		// One-way: they don't get me as a friend.
		expect((await search(pal, 'zz')).friends).toEqual([]);

		await act(me, 'removeFriend', { id: pal.id });
		expect((await search(me, tag)).friends).toEqual([]);
	});

	it('adds by id from search, so people without a username can be added', async () => {
		const me = await createUser();
		const pal = await createUser({ name: `NoHandle ${uniq()}` });
		expect(await act(me, 'addFriend', { id: pal.id })).toEqual({ friendAdded: pal.id });
		expect((await search(me, '')).friends).toEqual([{ id: pal.id, name: pal.name, username: null }]);
		const { outcome } = await import('../helpers/event');
		expect(await outcome(() => (actions as any).addFriend(fakeEvent({ user: me, path: '/friends', form: { id: 'nobody' } })))).toMatchObject({
			kind: 'fail',
			status: 404
		});
		expect(await outcome(() => (actions as any).addFriend(fakeEvent({ user: me, path: '/friends', form: { id: me.id } })))).toMatchObject({
			kind: 'fail',
			status: 400
		});
	});

	it('refuses unknown usernames and myself', async () => {
		const me = await createUser({ username: `me${uniq()}` });
		const { outcome } = await import('../helpers/event');
		expect(await outcome(() => (actions as any).addFriend(fakeEvent({ user: me, path: '/friends', form: { username: 'nobody-' + uniq() } })))).toMatchObject({
			kind: 'fail',
			status: 404
		});
		expect(await outcome(() => (actions as any).addFriend(fakeEvent({ user: me, path: '/friends', form: { username: me.username! } })))).toMatchObject({
			kind: 'fail',
			status: 400
		});
	});
});
