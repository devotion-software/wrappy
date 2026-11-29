import { error } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { user } from '#lib/server/db/schema';
import { getListAccess } from '#lib/server/access';
import { listOccasions } from '#lib/server/occasions';
import { icsCalendar, icsResponse, type CalendarEvent } from '#lib/server/calendar';
import type { RequestHandler } from './$types';

/** "Add to calendar" for a list: each occasion, or the list's date. Anyone who can see the list. */
export const GET: RequestHandler = async ({ params, locals, cookies, url }) => {
	const viewer = locals.user ? { id: locals.user.id, email: locals.user.email } : null;
	const access = await getListAccess(params.id, viewer, cookies);
	if (!access) error(404, 'List not found');
	const l = access.list;
	const [[owner], occasions] = await Promise.all([
		db.select({ name: user.name }).from(user).where(eq(user.id, l.ownerId)),
		l.santaId ? Promise.resolve([]) : listOccasions(l.id)
	]);
	const link = `${url.origin}/lists/${l.id}`;
	// Guests' calendars say whose it is; the owner's say which list.
	const label = (what: string) => (access.isOwner ? `${what} (${l.title})` : `${owner.name}: ${what}`);
	const events: CalendarEvent[] = occasions.length
		? occasions.map((o) => ({ uid: `occasion-${o.id}`, date: o.date, title: label(o.name), url: link, description: `Wish list: ${link}` }))
		: l.eventDate
			? [{ uid: `list-${l.id}`, date: l.eventDate, title: access.isOwner ? l.title : `${owner.name}: ${l.title}`, url: link, description: `Wish list: ${link}` }]
			: [];
	if (!events.length) error(404, 'This list has no dates yet.');
	return icsResponse(icsCalendar(l.title, events), l.title);
};
