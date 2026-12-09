import { fail, redirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { user } from '#lib/server/db/schema';
import { setUsername } from '#lib/server/username';
import { toCurrency } from '#lib/format';
import { getEmailPrefs, REMINDER_KINDS, REMINDER_LABELS, setEmailPrefs } from '#lib/server/emailPrefs';
import { accountSummary, deleteAccount } from '#lib/server/account';
import { needsConfirming } from '#lib/server/confirmed';
import { addBirthdayToList, birthdayLists, getAbout, parseAboutForm, saveAbout } from '#lib/server/about';
import { isoDay } from '#lib/server/reminders';
import { pushPublicKey } from '#lib/server/push';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const me = locals.user!.id;
	const [prefs, summary, about, lists, [row]] = await Promise.all([
		getEmailPrefs(me),
		accountSummary(me),
		getAbout(me),
		birthdayLists(me),
		db.select({ findable: user.findable }).from(user).where(eq(user.id, me))
	]);
	return {
		findable: row?.findable ?? true,
		emails: REMINDER_KINDS.map((kind) => ({ kind, label: REMINDER_LABELS[kind], on: prefs[kind] })),
		summary,
		about,
		birthdayLists: lists,
		pushKey: pushPublicKey()
	};
};

export const actions: Actions = {
	profile: async ({ request, locals }) => {
		const me = locals.user!;
		const fd = await request.formData();
		const name = String(fd.get('name') ?? '').trim();
		const username = String(fd.get('username') ?? '').trim();
		if (!name) return fail(400, { error: 'Add the name your friends know you by.' });
		if (name.length > 60) return fail(400, { error: 'Keep your name under 60 characters.' });
		const currency = toCurrency(fd.get('currency'), me.currency);
		// An unticked box isn't submitted, so the hidden field says the form had it.
		const findable = fd.has('findableField') ? fd.get('findable') === 'on' : undefined;
		await db
			.update(user)
			.set({ name, currency, ...(findable === undefined ? {} : { findable }) })
			.where(eq(user.id, me.id));
		if (username && username !== me.username) {
			const problem = await setUsername(me.id, username);
			if (problem) return fail(400, { usernameError: problem });
		}
		return { saved: true };
	},
	/** About me: sizes, favourites and a birthday, for people choosing presents. */
	about: async ({ request, locals }) => {
		const parsed = parseAboutForm(await request.formData());
		if ('error' in parsed) return fail(400, { aboutError: parsed.error });
		await saveAbout(locals.user!.id, parsed.about);
		return { aboutSaved: true };
	},
	/** Put their birthday on one of their lists as an occasion. */
	birthdayOccasion: async ({ request, locals }) => {
		const listId = String((await request.formData()).get('listId') ?? '');
		const res = await addBirthdayToList(locals.user!.id, listId, isoDay(new Date()));
		if ('error' in res) return fail(400, { birthdayError: res.error });
		return { birthdayAdded: res.added };
	},
	/** Reminder emails: each kind is a checkbox; unticked boxes aren't submitted, so absent = off. */
	emails: async ({ request, locals }) => {
		const fd = await request.formData();
		await setEmailPrefs(locals.user!.id, Object.fromEntries(REMINDER_KINDS.map((k) => [k, fd.get(k) === 'on'])));
		return { emailsSaved: true };
	},
	/**
	 * Delete the account. Someone getting presents for others says whether to keep those (under
	 * "Deleted account", so nobody buys them twice) or give them up for someone else to get.
	 */
	deleteAccount: needsConfirming(async ({ request, locals, cookies }) => {
		const me = locals.user!;
		const choice = String((await request.formData()).get('presents') ?? '');
		const { presents } = await accountSummary(me.id);
		if (presents && choice !== 'keep' && choice !== 'release') {
			return fail(400, { deleteError: 'Choose what happens to the presents you’re getting.' });
		}
		await deleteAccount(me, choice !== 'release');
		// The sessions are gone; drop the cookies too.
		for (const c of cookies.getAll()) if (c.name.includes('better-auth.')) cookies.delete(c.name, { path: '/' });
		redirect(303, '/goodbye');
	})
};
