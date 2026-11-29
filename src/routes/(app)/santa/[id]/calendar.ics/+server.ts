import { error } from '@sveltejs/kit';
import { getSanta, membersOf } from '#lib/server/santa';
import { formatPrice } from '#lib/format';
import { icsCalendar, icsResponse } from '#lib/server/calendar';
import type { RequestHandler } from './$types';

/**
 * "Add to calendar" for a Secret Santa's swap. Members and the organiser only. It never says who
 * you're buying for: calendars get shared and synced.
 */
export const GET: RequestHandler = async ({ params, locals, url }) => {
	const me = locals.user;
	if (!me) error(401, 'Log in first');
	const s = await getSanta(params.id);
	if (!s) error(404, 'Secret Santa not found');
	const members = await membersOf(s.id);
	if (s.ownerId !== me.id && !members.some((m) => m.userId === me.id)) error(404, 'Secret Santa not found');
	if (!s.exchangeDate) error(404, 'This Secret Santa has no swap date yet.');
	const link = `${url.origin}/santa/${s.id}`;
	const limit = formatPrice(s.priceLimit, s.currency);
	const event = {
		uid: `santa-${s.id}`,
		date: s.exchangeDate,
		title: `Secret Santa: ${s.name}`,
		description: [limit ? `Spending limit: ${limit}` : '', link].filter(Boolean).join('\n'),
		url: link
	};
	return icsResponse(icsCalendar(`Secret Santa: ${s.name}`, [event]), `secret-santa-${s.name}`);
};
