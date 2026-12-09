import { friendsLists, myLists } from '#lib/server/lists';
import { mySantas } from '#lib/server/santa';
import { getAbout } from '#lib/server/about';
import type { Actions, PageServerLoad } from './$types';

/** Set when someone says "Not now" to filling in About me; it asks again after this long. */
const ABOUT_NUDGE_COOKIE = 'about_nudge_hidden';
const ABOUT_NUDGE_SNOOZE = 60 * 60 * 24 * 60;

export const load: PageServerLoad = async ({ locals, cookies }) => {
	const me = locals.user!;
	const [mine, friends, santas, about] = await Promise.all([myLists(me.id), friendsLists(me.id, me.email), mySantas(me.id), getAbout(me.id)]);
	return {
		// Secret Santa wish lists are managed from the Secret Santa page.
		mine: mine.filter((l) => !l.santaId && !l.archived),
		archived: mine.filter((l) => !l.santaId && l.archived),
		friends,
		santas,
		// Nudge people who haven't told friends anything about themselves yet.
		askForAbout: !about && !cookies.get(ABOUT_NUDGE_COOKIE)
	};
};

export const actions: Actions = {
	hideAboutNudge: async ({ cookies }) => {
		cookies.set(ABOUT_NUDGE_COOKIE, '1', { path: '/', httpOnly: true, sameSite: 'lax', maxAge: ABOUT_NUDGE_SNOOZE });
		return { aboutNudgeHidden: true };
	}
};
