import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { list, listOccasion } from '#lib/server/db/schema';
import { getAbout, nextBirthday, parseAboutForm, saveAbout } from '#lib/server/about';
import { birthdayLabel } from '#lib/format';
import { load as accountLoad, actions as accountActions } from '../../src/routes/(app)/account/+page.server';
import { load as listLoad } from '../../src/routes/(app-public)/lists/[id]/+page.server';
import { load as profileLoad } from '../../src/routes/(app-public)/u/[username]/+page.server';
import { createList, createUser, uniq, type TestUser } from '../helpers/fixtures';
import { fakeEvent, formData, ok, outcome } from '../helpers/event';

const parse = (f: Record<string, string>) => parseAboutForm(formData(f));
const about = { sizes: 'M, shoes 6', colours: 'Green', likes: 'Hiking', avoid: 'Candles', birthday: '03-12' };

describe('About me form', () => {
	it('keeps what is filled in and leaves the rest empty', () => {
		expect(parse({ sizes: ' M ', likes: '', birthdayDay: '12', birthdayMonth: '3' })).toEqual({
			about: { sizes: 'M', colours: null, likes: null, avoid: null, birthday: '03-12' }
		});
		expect(parse({})).toEqual({ about: { sizes: null, colours: null, likes: null, avoid: null, birthday: null } });
	});

	it('checks lengths and the birthday', () => {
		expect(parse({ colours: 'x'.repeat(201) })).toEqual({ error: 'Keep that under 200 characters.' });
		expect(parse({ birthdayDay: '12' })).toMatchObject({ error: expect.stringMatching(/both the day and the month/) });
		expect(parse({ birthdayDay: '31', birthdayMonth: '2' })).toEqual({ error: 'That isn’t a real date.' });
		expect(parse({ birthdayDay: '29', birthdayMonth: '2' })).toMatchObject({ about: { birthday: '02-29' } });
	});

	it('says the birthday without a year, and works out when it next comes round', () => {
		expect(birthdayLabel('03-12')).toBe('12 March');
		expect(nextBirthday('03-12', '2026-01-05')).toBe('2026-03-12');
		expect(nextBirthday('03-12', '2026-03-12')).toBe('2026-03-12');
		expect(nextBirthday('03-12', '2026-11-29')).toBe('2027-03-12');
		expect(nextBirthday('02-29', '2026-11-29')).toBe('2027-02-28');
		expect(nextBirthday('02-29', '2027-11-29')).toBe('2028-02-29');
	});
});

describe('/account About me', () => {
	const ev = (me: TestUser, form?: Record<string, string>) => fakeEvent({ user: me, path: '/account', form });

	it('saves it, and clearing every field removes it', async () => {
		const me = await createUser();
		await ok(() => accountActions.about(ev(me, { sizes: 'L', birthdayDay: '1', birthdayMonth: '12' })));
		expect((await ok<any>(() => accountLoad(ev(me)))).about).toMatchObject({ sizes: 'L', birthday: '12-01' });
		await ok(() => accountActions.about(ev(me, {})));
		expect(await getAbout(me.id)).toBeNull();
		expect(await outcome(() => accountActions.about(ev(me, { sizes: 'x'.repeat(301) })))).toMatchObject({ kind: 'fail', status: 400 });
	});

	it('puts the birthday on a list as an occasion on its next date, once', async () => {
		const me = await createUser();
		const l = await createList(me, { title: 'Wishes' });
		const other = await createList(await createUser());
		expect(await outcome(() => accountActions.birthdayOccasion(ev(me, { listId: l.id })))).toMatchObject({
			kind: 'fail',
			data: { birthdayError: 'Add your birthday first.' }
		});
		await saveAbout(me.id, { ...about, birthday: '01-15' });
		expect((await ok<any>(() => accountLoad(ev(me)))).birthdayLists).toEqual([{ id: l.id, title: 'Wishes', hasBirthday: false }]);

		expect(await ok(() => accountActions.birthdayOccasion(ev(me, { listId: l.id })))).toEqual({ birthdayAdded: 'Wishes' });
		const [occ] = await db.select().from(listOccasion).where(eq(listOccasion.listId, l.id));
		expect(occ.name).toBe('Birthday');
		expect(occ.occasionDate).toMatch(/-01-15$/);
		expect((await db.select().from(list).where(eq(list.id, l.id)))[0].eventDate).toBe(occ.occasionDate);
		expect((await ok<any>(() => accountLoad(ev(me)))).birthdayLists[0].hasBirthday).toBe(true);

		expect(await outcome(() => accountActions.birthdayOccasion(ev(me, { listId: l.id })))).toMatchObject({ kind: 'fail' });
		expect(await outcome(() => accountActions.birthdayOccasion(ev(me, { listId: other.id })))).toMatchObject({
			kind: 'fail',
			data: { birthdayError: 'Pick one of your lists.' }
		});
	});
});

describe('who sees About me', () => {
	it('guests on a list see it; the owner is only told whether there is one', async () => {
		const owner = await createUser();
		await saveAbout(owner.id, about);
		const l = await createList(owner, { visibility: 'public' });
		const view = (user: TestUser | null) => ok<any>(() => listLoad(fakeEvent({ user, path: `/lists/${l.id}`, params: { id: l.id } })));
		expect((await view(await createUser())).about).toEqual(about);
		expect((await view(null)).about).toEqual(about);
		expect(await view(owner)).toMatchObject({ about: null, hasAbout: true });
	});

	it('on a profile, only people who can see one of their lists see it', async () => {
		const username = `about${uniq()}`;
		const owner = await createUser({ username });
		await saveAbout(owner.id, about);
		const profile = (user: TestUser | null) => ok<any>(() => (profileLoad as any)(fakeEvent({ user, params: { username } })));

		expect((await profile(await createUser())).about).toBeNull();
		expect((await profile(owner)).about).toEqual(about);

		await createList(owner, { visibility: 'public' });
		expect((await profile(null)).about).toEqual(about);
	});
});
