/**
 * Error reporting. Always logs to the console; when SENTRY_DSN is set, also sends the error to
 * Sentry (or anything that accepts Sentry's envelope format, such as GlitchTip).
 *
 * Kept deliberately small, with no SDK: one HTTP request per error, no breadcrumbs or tracing.
 * Nothing personal is sent: the route pattern rather than the URL (secret-link tokens live in
 * paths), and a user id but never an email or name.
 */

export interface ErrorContext {
	/** Where it happened, e.g. 'request', 'reminders', 'prices'. */
	source: string;
	/** SvelteKit route id, e.g. '/(app-public)/lists/[id]'. */
	route?: string | null;
	method?: string;
	status?: number;
	userId?: string | null;
	extra?: Record<string, string | number | boolean | null>;
}

interface Dsn {
	url: string;
	key: string;
	raw: string;
}

/** "https://<key>@<host>/<project>" → where to send events, and the key to sign them with. */
export function parseDsn(dsn: string | undefined): Dsn | null {
	if (!dsn) return null;
	try {
		const u = new URL(dsn);
		const project = u.pathname.replace(/^\/+|\/+$/g, '');
		if (!u.username || !project || !/^https?:$/.test(u.protocol)) return null;
		return { url: `${u.protocol}//${u.host}/api/${project}/envelope/`, key: decodeURIComponent(u.username), raw: dsn };
	} catch {
		return null;
	}
}

interface Frame {
	function?: string;
	filename?: string;
	lineno?: number;
	colno?: number;
	in_app: boolean;
}

/** V8 stack lines → Sentry frames (oldest first, as Sentry expects). */
export function stackFrames(stack: string | undefined): Frame[] {
	if (!stack) return [];
	const frames: Frame[] = [];
	for (const line of stack.split('\n').slice(1)) {
		const m = line.match(/^\s*at (?:async )?(?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/);
		if (!m) continue;
		const filename = m[2].replace(/^file:\/\//, '');
		frames.push({
			function: m[1] || undefined,
			filename,
			lineno: Number(m[3]),
			colno: Number(m[4]),
			in_app: !/node_modules|node:internal|^node:/.test(filename)
		});
	}
	return frames.reverse();
}

const randomHex = () => crypto.randomUUID().replaceAll('-', '');

/** The event Sentry stores, in its JSON shape. */
export function sentryEvent(error: unknown, ctx: ErrorContext, now = new Date()) {
	const err = error instanceof Error ? error : new Error(typeof error === 'string' ? error : JSON.stringify(error));
	return {
		event_id: randomHex(),
		timestamp: now.getTime() / 1000,
		platform: 'node',
		level: 'error',
		logger: ctx.source,
		server_name: 'wrappy',
		environment: process.env.SENTRY_ENVIRONMENT ?? (process.env.NODE_ENV === 'production' ? 'production' : 'development'),
		...(process.env.SOURCE_COMMIT ? { release: process.env.SOURCE_COMMIT } : {}),
		transaction: ctx.route ?? ctx.source,
		tags: {
			source: ctx.source,
			...(ctx.route ? { route: ctx.route } : {}),
			...(ctx.method ? { method: ctx.method } : {}),
			...(ctx.status ? { status: String(ctx.status) } : {})
		},
		...(ctx.userId ? { user: { id: ctx.userId } } : {}),
		...(ctx.extra ? { extra: ctx.extra } : {}),
		exception: {
			values: [{ type: err.name || 'Error', value: err.message, stacktrace: { frames: stackFrames(err.stack) } }]
		}
	};
}

/** Don't send the same error more than once a minute: a broken page shouldn't flood the inbox. */
const recent = new Map<string, number>();
const QUIET_MS = 60_000;

function seenRecently(key: string, now: number): boolean {
	for (const [k, at] of recent) if (now - at > QUIET_MS) recent.delete(k);
	if (recent.has(key)) return true;
	recent.set(key, now);
	return false;
}

/**
 * Log an error, and send it to Sentry when SENTRY_DSN is set. Never throws: reporting a failure
 * must not cause another one. Resolves once sent (or skipped), for tests and jobs.
 */
export async function reportError(error: unknown, ctx: ErrorContext): Promise<void> {
	console.error(`[${ctx.source}]${ctx.route ? ` ${ctx.method ?? ''} ${ctx.route}` : ''}`, error);
	const dsn = parseDsn(process.env.SENTRY_DSN);
	if (!dsn) return;
	const event = sentryEvent(error, ctx);
	const first = event.exception.values[0];
	if (seenRecently(`${ctx.source}|${ctx.route ?? ''}|${first.type}|${first.value}`, Date.now())) return;
	const body = [
		JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString(), dsn: dsn.raw }),
		JSON.stringify({ type: 'event' }),
		JSON.stringify(event)
	].join('\n');
	try {
		const res = await fetch(dsn.url, {
			method: 'POST',
			headers: {
				'content-type': 'application/x-sentry-envelope',
				'x-sentry-auth': `Sentry sentry_version=7, sentry_key=${dsn.key}, sentry_client=wrappy/1.0`
			},
			body,
			signal: AbortSignal.timeout(5000)
		});
		if (!res.ok) console.error(`[errors] Sentry said ${res.status}`);
	} catch (e) {
		console.error('[errors] could not reach Sentry', e);
	}
}

/** For tests: forget which errors were sent recently. */
export function resetReported() {
	recent.clear();
}
