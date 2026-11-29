import { error, json } from '@sveltejs/kit';
import { hasSubscription, isPushEndpoint, parseSubscription, pushPublicKey, removeSubscription, saveSubscription } from '#lib/server/push';
import type { RequestHandler } from './$types';

/**
 * Turn notifications on or off for this browser. JSON only, so another site can't post here
 * without a CORS preflight we never answer.
 */
async function body(request: Request): Promise<Record<string, unknown>> {
	if (!request.headers.get('content-type')?.startsWith('application/json')) error(415, 'Send JSON.');
	try {
		return (await request.json()) as Record<string, unknown>;
	} catch {
		error(400, 'That wasn’t valid JSON.');
	}
}

function signedIn(locals: App.Locals) {
	if (!locals.user) error(401, 'Log in first.');
	if (!pushPublicKey()) error(503, 'Notifications aren’t set up on this server.');
	return locals.user;
}

/** Is this browser's subscription one we know, for this person? */
export const GET: RequestHandler = async ({ locals, url }) => {
	const me = signedIn(locals);
	const endpoint = url.searchParams.get('endpoint') ?? '';
	return json({ on: isPushEndpoint(endpoint) && (await hasSubscription(me.id, endpoint)) });
};

export const POST: RequestHandler = async ({ locals, request }) => {
	const me = signedIn(locals);
	const sub = parseSubscription((await body(request)).subscription);
	if (!sub) error(400, 'That isn’t a subscription from a browser’s push service.');
	await saveSubscription(me.id, sub);
	return json({ on: true });
};

export const DELETE: RequestHandler = async ({ locals, request }) => {
	const me = signedIn(locals);
	const { endpoint } = await body(request);
	if (typeof endpoint === 'string') await removeSubscription(me.id, endpoint);
	return json({ on: false });
};
