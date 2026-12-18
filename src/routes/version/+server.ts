import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/** Which build is running: the package version and the commit it was built from (null if unknown). */
export const GET: RequestHandler = () =>
	json({ version: __APP_VERSION__, commit: __APP_COMMIT__ }, { headers: { 'cache-control': 'no-store' } });
