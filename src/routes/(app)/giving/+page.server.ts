import { givingActions, loadGiving } from '#lib/server/giving';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const me = locals.user!;
	return { people: await loadGiving(me), currency: me.currency };
};

// Marking bought and letting go of a present post to the list's own actions (claims.ts / extras.ts),
// so the rules live in one place.
export const actions: Actions = { ...givingActions };
