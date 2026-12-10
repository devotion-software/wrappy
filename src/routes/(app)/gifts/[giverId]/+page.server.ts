import { error, redirect } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { giftContact, giftThanks } from '#lib/server/db/schema';
import { knownPeople } from '#lib/server/lists';
import { allReceived, getContact, giftNoteActions, giverOptions, revealedGivers, thankedPeople, thanksActions } from '#lib/server/gifts';
import type { Actions, PageServerLoad } from './$types';
import { needsConfirming } from '#lib/server/confirmed';

/** One giver's page: an account holder (by user id) or one of your contacts (by contact id). */
export const load: PageServerLoad = async ({ locals, params }) => {
	const me = locals.user!;
	const account = (await knownPeople(me.id)).find((p) => p.id === params.giverId);
	const contact = account ? null : await getContact(me.id, params.giverId);
	if (!account && !contact) error(404, "We couldn't find that person.");
	const person = account ? { ...account, isContact: false } : { ...contact!, isContact: true };

	const [revealed, all, options, thanked] = await Promise.all([
		revealedGivers(me.id),
		allReceived(me.id),
		giverOptions(me.id),
		thankedPeople(me.id)
	]);
	return {
		person,
		received: person.isContact || revealed.includes(person.id),
		thanked: thanked.includes(person.id),
		// Joint presents show under each of the people they're from, with who else they're from.
		fromLists: all.fromLists
			.filter((g) => g.giverId === person.id || g.alsoFrom.some((w) => w.id === person.id))
			.map((g) => ({
				...g,
				with: [
					...(g.alsoFrom.length && g.giverId !== person.id ? [options.find((o) => o.id === g.giverId)?.name ?? 'someone'] : []),
					...g.alsoFrom.filter((w) => w.id !== person.id).map((w) => w.name)
				]
			})),
		noted: all.noted.filter((g) => g.giverId === person.id),
		extras: all.extras
			.filter((g) => g.giverId === person.id || g.alsoFrom.some((w) => w.id === person.id))
			.map((g) => ({
				...g,
				with: [
					...(g.giverId !== person.id ? [options.find((o) => o.id === g.giverId)?.name ?? 'someone'] : []),
					...g.alsoFrom.filter((w) => w.id !== person.id).map((w) => w.name)
				]
			})),
		// Who else a present could be from (for "From someone else?").
		others: options.filter((o) => o.id !== person.id)
	};
};

export const actions: Actions = {
	...giftNoteActions,
	...thanksActions,
	/** Remove a contact and every present noted from them. */
	deleteContact: needsConfirming(async ({ locals, params }) => {
		const me = locals.user!;
		await db.delete(giftContact).where(and(eq(giftContact.id, params.giverId), eq(giftContact.ownerId, me.id)));
		await db.delete(giftThanks).where(and(eq(giftThanks.personId, params.giverId), eq(giftThanks.ownerId, me.id)));
		redirect(303, '/gifts');
	})
};
