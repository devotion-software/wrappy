import { sql } from 'drizzle-orm';
import { createMonitor } from '@devotion/monitor';
import { db } from '#lib/server/db';
import type { RequestHandler } from './$types';

/**
 * Health check for the load balancer and the devotion.software admin monitor: 200 while this
 * instance can reach the database, 503 otherwise. Anyone gets `{ ok, status }`; a request with
 * `Authorization: Bearer <MONITOR_TOKEN>` also gets the version, commit, uptime and each check.
 */
const monitor = createMonitor({
	app: 'wrappy',
	version: __APP_VERSION__,
	// Baked in at build time; when it wasn't, the library falls back to SOURCE_COMMIT at runtime.
	commit: __APP_COMMIT__ ?? undefined,
	checks: { db: () => db.execute(sql`SELECT 1`) }
});

export const GET: RequestHandler = ({ request }) => monitor.handler(request);
