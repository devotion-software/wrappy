import { error, fail, redirect } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { santaMember, user } from '#lib/server/db/schema';
import { privateListsSharedWith, publicListsOf } from '#lib/server/lists';
import { getAbout } from '#lib/server/about';
import { plural } from '#lib/format';
import { addFriend, friendIdsAmong, removeFriend, userIdByUsername } from '#lib/server/friends';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
	const [u] = await db
		.select({ id: user.id, name: user.name, username: user.username })
		.from(user)
		.where(eq(user.username, params.username.toLowerCase()))
		.limit(1);
	if (!u) error(404, 'No one has that username.');
	const lists = await publicListsOf(u.id);
	// Only for the person viewing; never in the link preview below.
	const sharedLists = locals.user ? await privateListsSharedWith(u.id, locals.user) : [];
	// About me goes to the same people as their lists: anyone who can see at least one, which
	// includes whoever drew them in a Secret Santa.
	const canSeeAbout =
		lists.length || sharedLists.length || locals.user?.id === u.id || (locals.user && (await isSantaOf(locals.user.id, u.id)));
	const about = canSeeAbout ? await getAbout(u.id) : null;
	return {
		profile: { name: u.name, username: u.username!, isMe: false },
		lists,
		sharedLists,
		about,
		profileUserId: u.id,
		isFriend: locals.user && locals.user.id !== u.id ? (await friendIdsAmong(locals.user.id, [u.id])).has(u.id) : false,
		meta: {
			title: `${u.name}'s wish lists`,
			description: lists.length ? `${plural(lists.length, 'wish list')} on Wrappy.` : `${u.name} is on Wrappy.`
		}
	};
};

export const actions: Actions = {
	addFriend: async ({ params, locals }) => {
		if (!locals.user) redirect(303, `/signin?next=${encodeURIComponent(`/u/${params.username}`)}`);
		const id = await userIdByUsername(params.username);
		if (!id) error(404, 'No one has that username.');
		if (id === locals.user.id) return fail(400, { friendError: "That's you." });
		await addFriend(locals.user.id, id);
		return { friendAdded: true };
	},

	removeFriend: async ({ params, locals }) => {
		if (!locals.user) redirect(303, `/signin?next=${encodeURIComponent(`/u/${params.username}`)}`);
		const id = await userIdByUsername(params.username);
		if (id) await removeFriend(locals.user.id, id);
		return { friendRemoved: true };
	}
};

/** `giverId` drew `recipientId` in a Secret Santa. */
async function isSantaOf(giverId: string, recipientId: string): Promise<boolean> {
	const [row] = await db
		.select({ santaId: santaMember.santaId })
		.from(santaMember)
		.where(and(eq(santaMember.userId, giverId), eq(santaMember.assignedToId, recipientId)))
		.limit(1);
	return !!row;
}
