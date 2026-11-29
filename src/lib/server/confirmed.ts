import { fail, type RequestEvent } from '@sveltejs/kit';
import { CONFIRMED_FIELD } from '#lib/confirmed';

export const NOT_CONFIRMED = 'Press the button again and answer the question first.';

/**
 * Wrap an action that deletes or reveals something so it only runs once the person has said yes
 * on the page. Without that answer (the page's scripts hadn't loaded, say) nothing happens.
 * Reads a copy of the form, so the action itself can still read the request as usual.
 */
export function needsConfirming<E extends RequestEvent, R>(action: (event: E) => R) {
	return async (event: E) => {
		const fd = await event.request
			.clone()
			.formData()
			.catch(() => null);
		if (fd?.get(CONFIRMED_FIELD) !== '1') return fail(400, { confirmError: NOT_CONFIRMED });
		return action(event);
	};
}
