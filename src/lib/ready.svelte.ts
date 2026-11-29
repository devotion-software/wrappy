/**
 * Whether the page's scripts have loaded. Buttons that ask before doing something stay disabled
 * until then: a tap on the server-rendered page would otherwise skip the question.
 * Set by the root layout; always false while rendering on the server.
 */
export const app = $state({ ready: false });
