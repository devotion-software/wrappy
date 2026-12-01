import { mySantas, myInvites } from '#lib/server/santa';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const me = locals.user!;
	const [santas, invites] = await Promise.all([mySantas(me.id), myInvites(me.id, me.email)]);
	return { santas, invites: invites.map((i) => ({ id: i.id, name: i.name, organiserName: i.organiserName, joinToken: i.joinToken })) };
};
