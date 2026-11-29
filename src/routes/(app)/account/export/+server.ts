import { error } from '@sveltejs/kit';
import { exportAccount } from '#lib/server/account';
import type { RequestHandler } from './$types';

/** "Download my data": everything Wrappy holds about you, as a JSON file. */
export const GET: RequestHandler = async ({ locals, url }) => {
	// The (app) layout's sign-in check doesn't cover endpoints.
	if (!locals.user) error(401, 'Log in to download your data.');
	const data = await exportAccount(locals.user.id, url.origin);
	const day = new Date().toISOString().slice(0, 10);
	return new Response(JSON.stringify(data, null, 2), {
		headers: {
			'content-type': 'application/json; charset=utf-8',
			'content-disposition': `attachment; filename="wrappy-data-${day}.json"`,
			'cache-control': 'no-store'
		}
	});
};
