import { friendsLists } from '#lib/server/lists';
import { createGroup, myGroups, parseGroupName } from '#lib/server/groups';
import { addFriend, friendIdsAmong, friendsOf, myFriends, removeFriend, searchPeople, userExists, userIdByUsername } from '#lib/server/friends';
import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const me = locals.user!;
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 80);
	const results = q.length >= 2 ? await searchPeople(me.id, q) : [];

	const [shared, groups, friends, addedMe, added] = await Promise.all([
		friendsLists(me.id, me.email),
		myGroups(me.id),
		myFriends(me.id),
		friendsOf(me.id),
		friendIdsAmong(
			me.id,
			results.map((r) => r.id)
		)
	]);
	return {
		q,
		results: results.map((r) => ({ ...r, isFriend: added.has(r.id) })),
		shared,
		groups,
		friends,
		addedMe
	};
};

export const actions: Actions = {
	addFriend: async ({ locals, request }) => {
		// Search results post an id (not everyone has a username); typing a username still works.
		const fd = await request.formData();
		const byId = String(fd.get('id') ?? '');
		const username = String(fd.get('username') ?? '');
		const id = byId ? ((await userExists(byId)) ? byId : null) : await userIdByUsername(username);
		if (!id) return fail(404, { friendError: byId ? 'That person has left Wrappy.' : 'No one has that username.' });
		if (id === locals.user!.id) return fail(400, { friendError: "That's you." });
		await addFriend(locals.user!.id, id);
		return { friendAdded: byId || username };
	},

	removeFriend: async ({ locals, request }) => {
		const id = String((await request.formData()).get('id') ?? '');
		if (id) await removeFriend(locals.user!.id, id);
		return { friendRemoved: true };
	},

	createGroup: async ({ locals, request }) => {
		const parsed = parseGroupName((await request.formData()).get('name'));
		if ('error' in parsed) return fail(400, { groupError: parsed.error });
		const id = await createGroup(locals.user!.id, parsed.name);
		redirect(303, `/groups/${id}`);
	}
};
