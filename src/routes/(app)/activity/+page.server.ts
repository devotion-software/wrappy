import { activityFor, dbNow, lastSeen, markSeen } from '#lib/server/activity';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const me = locals.user!;
	// The database's clock, as what you're marking seen was stamped by it (see dbNow).
	const now = await dbNow();
	const [seen, entries] = await Promise.all([lastSeen(me.id), activityFor(me, now)]);
	// Looking at the page counts as seeing all of it; this visit still marks what was new.
	await markSeen(me.id, now);
	return {
		entries: entries.map((e) => ({ ...e, isNew: !seen || e.at > seen })),
		now
	};
};
