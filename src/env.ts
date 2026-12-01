import { defineEnvVars } from '@sveltejs/kit/env';

/** Variables the browser needs, read when the app starts (so one Docker image works anywhere). */
const optional = (value: string | undefined) => value || undefined;

export const variables = defineEnvVars({
	SENTRY_DSN: {
		public: true,
		schema: optional,
		description: 'Sentry DSN. Errors and traces are only sent when this is set.'
	},
	SENTRY_ENVIRONMENT: {
		public: true,
		schema: optional,
		description: 'Sentry environment name. Defaults to production (development in dev).'
	},
	SENTRY_TRACES_SAMPLE_RATE: {
		public: true,
		schema: optional,
		description: 'Share of requests and page loads traced, 0–1. Defaults to 0.1.'
	}
});
