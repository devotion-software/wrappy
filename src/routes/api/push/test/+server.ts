import { error, json } from '@sveltejs/kit';
import { pushPublicKey, sendPush } from '#lib/server/push';
import { takePushTestBudget } from '#lib/server/rateLimit';
import type { RequestHandler } from './$types';

/** "Send me a test": a notification to every browser you've turned them on in. */
export const POST: RequestHandler = async ({ locals }) => {
	if (!locals.user) error(401, 'Log in first.');
	if (!pushPublicKey()) error(503, 'Notifications aren’t set up on this server.');
	if (!(await takePushTestBudget(locals.user.id))) error(429, 'That’s a lot of tests. Try again in a while.');
	const sent = await sendPush([locals.user.id], {
		title: 'Notifications are on',
		body: "This is how Wrappy will tell you when there's news.",
		url: '/activity',
		tag: 'test'
	});
	return json({ sent });
};
