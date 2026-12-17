import { error, fail } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { santa, santaMember } from '#lib/server/db/schema';
import { getSanta, membersOf } from '#lib/server/santa';
import { needsConfirming } from '#lib/server/confirmed';
import type { Actions, PageServerLoad, RequestEvent } from './$types';

/**
 * Opening presents together: the organiser (or an admin) picks people at random to open theirs, one at a time,
 * and ticks them off. Who someone's Santa was only leaves the server once that person has opened
 * their present and the organiser has chosen to show it (santa.revealOnOpen).
 */
async function organiserSanta(event: RequestEvent | Parameters<PageServerLoad>[0]) {
	const s = await getSanta(event.params.id);
	if (!s) error(404, 'Secret Santa not found');
	const me = event.locals.user!.id;
	const admin =
		s.ownerId !== me &&
		(await db
			.select({ userId: santaMember.userId })
			.from(santaMember)
			.where(and(eq(santaMember.santaId, s.id), eq(santaMember.userId, me), eq(santaMember.isAdmin, true)))
			.limit(1)).length > 0;
	// Same answer as for a stranger, so members can't tell the page exists.
	if (s.ownerId !== me && !admin) error(404, 'Secret Santa not found');
	return s;
}

export const load: PageServerLoad = async (event) => {
	const s = await organiserSanta(event);
	const members = s.status === 'drawn' ? await membersOf(s.id) : [];
	const nameOf = new Map(members.map((m) => [m.userId, m.name]));
	const santaOf = new Map(members.filter((m) => m.assignedToId).map((m) => [m.assignedToId!, m.userId]));
	return {
		santa: { id: s.id, name: s.name, drawn: s.status === 'drawn', reveal: s.revealOnOpen },
		people: members.map((m) => {
			const giver = santaOf.get(m.userId);
			return {
				id: m.userId,
				name: m.name,
				opened: m.openedAt !== null,
				from: s.revealOnOpen && m.openedAt && giver ? (nameOf.get(giver) ?? null) : null
			};
		})
	};
};

/** A member of this drawn exchange, named by the form. */
async function memberFrom(event: RequestEvent) {
	const s = await organiserSanta(event);
	if (s.status !== 'drawn') error(400, 'Draw names first.');
	const userId = String((await event.request.formData()).get('userId') ?? '');
	const members = await membersOf(s.id);
	if (!members.some((m) => m.userId === userId)) return { s, userId: null };
	return { s, userId };
}

const where = (santaId: string, userId: string) => and(eq(santaMember.santaId, santaId), eq(santaMember.userId, userId));

export const actions: Actions = {
	/** They've opened their present. */
	opened: async (event) => {
		const { s, userId } = await memberFrom(event);
		if (!userId) return fail(400, { openError: "They're not in this Secret Santa." });
		await db.update(santaMember).set({ openedAt: new Date() }).where(where(s.id, userId));
		return { opened: userId };
	},

	/** Ticked by mistake: back in the hat. */
	unopened: async (event) => {
		const { s, userId } = await memberFrom(event);
		if (!userId) return fail(400, { openError: "They're not in this Secret Santa." });
		await db.update(santaMember).set({ openedAt: null }).where(where(s.id, userId));
		return { unopened: userId };
	},

	/** Show (or stop showing) who each opened present was from. */
	reveal: async (event) => {
		const s = await organiserSanta(event);
		const on = (await event.request.formData()).get('reveal') === 'on';
		await db.update(santa).set({ revealOnOpen: on }).where(eq(santa.id, s.id));
		return { reveal: on };
	},

	/** Everyone back in the hat, to start again. */
	reset: needsConfirming(async (event) => {
		const s = await organiserSanta(event);
		await db.update(santaMember).set({ openedAt: null }).where(eq(santaMember.santaId, s.id));
		return { reset: true };
	})
};
