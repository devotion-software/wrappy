import { activityFor, lastSeen, markSeen } from '#lib/server/activity';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const me = locals.user!;
	const now = new Date();
	const [seen, entries] = await Promise.all([lastSeen(me.id), activityFor(me, now)]);
	// Looking at the page counts as seeing all of it; this visit still marks what was new.
	await markSeen(me.id, now);
	return {
		entries: entries.map((e) => ({ ...e, isNew: !seen || e.at > seen })),
		now
	};
};
