/**
 * Sentry settings shared by the server (src/instrumentation.server.ts) and the browser
 * (src/hooks.client.ts).
 *
 * Privacy: list ids and invite / unsubscribe tokens are secret links, so they must never reach
 * Sentry. Every URL-ish string in an event has its query string dropped and any id-or-token-sized
 * segment replaced, and no cookies, headers, IPs, names or emails are sent: only a user id.
 */
import type { Breadcrumb, ErrorEvent, Event } from '@sentry/sveltekit';

/** Ids are 22 characters and tokens 40 (server/ids.ts); real words in our paths are far shorter. */
const SECRET = /[A-Za-z0-9_-]{20,}/g;
/** A query string or fragment inside a URL or path, up to whitespace or a quote. */
const QUERY = /[?#][^\s"'`]*/g;

/** "/s/AbC…40 chars?next=/x" → "/s/:token" */
export function scrub(text: string): string;
export function scrub(text: string | undefined): string | undefined;
export function scrub(text: string | undefined): string | undefined {
	if (!text) return text;
	return text.replace(QUERY, '').replace(SECRET, ':token');
}

/** Only the ids and tokens, for text where "?" isn't a query string. */
export const scrubIds = (text: string) => text.replace(SECRET, ':token');

/** Scrubs string values one level deep (span and breadcrumb data are flat). */
function scrubValues<T extends Record<string, unknown> | undefined>(data: T): T {
	if (!data) return data;
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(data)) out[k] = typeof v === 'string' ? scrub(v) : v;
	return out as T;
}

/**
 * Span attributes the SDK adds even with sendDefaultPii off: the visitor's IP, the raw query string
 * (no "?", so scrub() can't spot it) and every request header, cookies included.
 */
const DROPPED_ATTRIBUTE = /^(user\.(ip_address|email|name|username)|client\.address|url\.query|http\.query|http\.(request|response)\.header\.)/;
/** Prose and SQL, where "?" is a question or a placeholder rather than a query string. */
const PROSE_ATTRIBUTE = /^(db\.query\.|sveltekit\.load\.result\.message$|sentry\.status\.message$)/;

/** Span attributes are plain values, or `{ value, type }` once typed. */
function scrubAttributes(attrs: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(attrs)) {
		if (DROPPED_ATTRIBUTE.test(k)) continue;
		const clean = PROSE_ATTRIBUTE.test(k) ? scrubIds : scrub;
		if (typeof v === 'string') out[k] = clean(v);
		else if (v && typeof v === 'object' && 'value' in v && typeof v.value === 'string') out[k] = { ...v, value: clean(v.value) };
		else out[k] = v;
	}
	return out;
}

/**
 * Spans are streamed to Sentry one by one (the SDK's default), so they skip beforeSend: their name
 * and attributes (url.full, url.path, http.target…) are scrubbed here.
 */
export function scrubSpan<T extends { name: string; attributes: Record<string, unknown> }>(span: T): T {
	return { ...span, name: scrub(span.name), attributes: scrubAttributes(span.attributes) };
}

export function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb {
	return { ...crumb, message: scrub(crumb.message), data: scrubValues(crumb.data) };
}

/** Strips anything that could hold a secret link or personal details from an error or transaction. */
export function scrubEvent<T extends Event>(event: T): T {
	if (event.request) {
		const ua = event.request.headers?.['user-agent'] ?? event.request.headers?.['User-Agent'];
		event.request = {
			method: event.request.method,
			url: scrub(event.request.url),
			...(ua ? { headers: { 'user-agent': ua } } : {})
		};
	}
	if (event.user) event.user = event.user.id ? { id: event.user.id } : undefined;
	event.transaction = scrub(event.transaction);
	if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb);
	if (event.spans) {
		for (const span of event.spans) {
			span.description = scrub(span.description);
			span.data = scrubValues(span.data);
		}
	}
	const trace = event.contexts?.trace;
	if (trace?.data) trace.data = scrubValues(trace.data);
	for (const ex of event.exception?.values ?? []) if (ex.value) ex.value = scrubIds(ex.value);
	return event;
}

/** 0–1, defaulting to 10% of requests / page loads traced. */
export function tracesSampleRate(value: string | undefined): number {
	const n = Number(value);
	return value && Number.isFinite(n) && n >= 0 && n <= 1 ? n : 0.1;
}

/** Options common to both SDKs. */
export function sharedOptions() {
	return {
		sendDefaultPii: false,
		beforeSend: (event: ErrorEvent) => scrubEvent(event),
		beforeSendSpan: scrubSpan,
		beforeBreadcrumb: (crumb: Breadcrumb) => scrubBreadcrumb(crumb)
	};
}
