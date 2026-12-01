import * as Sentry from '@sentry/sveltekit';
import { dev } from '$app/env';
import { SENTRY_DSN, SENTRY_ENVIRONMENT, SENTRY_TRACES_SAMPLE_RATE } from '$app/env/public';
import { sharedOptions, tracesSampleRate } from '#lib/sentry';

// Browser errors and page-load / navigation traces. Off unless SENTRY_DSN is set. No session
// replay: lists hold addresses and gift plans.
if (SENTRY_DSN) {
	Sentry.init({
		dsn: SENTRY_DSN,
		environment: SENTRY_ENVIRONMENT ?? (dev ? 'development' : 'production'),
		tracesSampleRate: tracesSampleRate(SENTRY_TRACES_SAMPLE_RATE),
		// Send through our own server (instrumentation.server.ts forwards it to Sentry).
		tunnel: true,
		...sharedOptions()
	});
}

export const handleError = Sentry.handleErrorWithSentry();
