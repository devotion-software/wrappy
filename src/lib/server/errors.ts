/**
 * Error reporting for background work (reminders, price checks, push). Always logs to the console;
 * when SENTRY_DSN is set (src/instrumentation.server.ts), also sends the error to Sentry, tagged
 * with where it came from. Request errors go through handleError in hooks.server.ts instead.
 *
 * Nothing personal is sent: lib/sentry.ts scrubs ids and tokens from every event, and the user is
 * an id, never an email or name.
 */
import * as Sentry from '@sentry/sveltekit';

export interface ErrorContext {
	/** Where it happened, e.g. 'reminders', 'prices', 'push'. */
	source: string;
	userId?: string | null;
	extra?: Record<string, string | number | boolean | null>;
}

/** Log an error and send it to Sentry. Never throws: reporting a failure must not cause another one. */
export async function reportError(error: unknown, ctx: ErrorContext): Promise<void> {
	console.error(`[${ctx.source}]`, error);
	try {
		Sentry.withScope((scope) => {
			scope.setTag('source', ctx.source);
			if (ctx.userId) scope.setUser({ id: ctx.userId });
			if (ctx.extra) scope.setExtras(ctx.extra);
			Sentry.captureException(error);
		});
	} catch (e) {
		console.error('[errors] could not report to Sentry', e);
	}
}
