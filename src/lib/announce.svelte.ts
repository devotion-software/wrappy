/**
 * Tell screen-reader users what just happened, for changes made without a page load: reserving,
 * adding an item, saving. The root layout shows `live.text` in a polite live region (see
 * Announcer.svelte); sighted users already see the change on the page.
 */
export const live = $state({ text: '' });

let timer: ReturnType<typeof setTimeout> | undefined;

/** Announce a message. The same message twice in a row is still read out. */
export function announce(text: string) {
	clearTimeout(timer);
	live.text = '';
	// Empty the region first, then fill it a moment later: screen readers read changes, not content.
	timer = setTimeout(() => (live.text = text), 100);
}

/** A form action's name from its URL: "?/claim" → "claim". */
export function actionName(action: URL): string {
	return action.search.match(/[?&]\/(\w+)/)?.[1] ?? 'default';
}
