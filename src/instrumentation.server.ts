/**
 * Starts Sentry on the server. SvelteKit runs this before any app code so the SDK can hook into
 * Node's http module and SvelteKit's own tracing. Off unless SENTRY_DSN is set.
 */
import * as Sentry from '@sentry/sveltekit';
import { sharedOptions, tracesSampleRate } from '#lib/sentry';

const dsn = process.env.SENTRY_DSN;
if (dsn && !process.env.VITEST) {
	Sentry.init({
		dsn,
		environment: process.env.SENTRY_ENVIRONMENT ?? (process.env.NODE_ENV === 'production' ? 'production' : 'development'),
		// Coolify sets SOURCE_COMMIT; otherwise the build plugin's injected release is used.
		...(process.env.SOURCE_COMMIT ? { release: process.env.SOURCE_COMMIT } : {}),
		serverName: 'wrappy',
		tracesSampleRate: tracesSampleRate(process.env.SENTRY_TRACES_SAMPLE_RATE),
		// Browser events come in through our own origin (see hooks.client.ts), so the CSP stays
		// connect-src 'self' and ad-blockers don't drop them.
		integrations: [Sentry.serveTunnelIntegration()],
		...sharedOptions()
	});
}
