import { describe, expect, it } from 'vitest';
import pkg from '../../../package.json' with { type: 'json' };
import { GET } from './+server';

describe('GET /version', () => {
	it('reports the package version and build commit, uncached', async () => {
		const res = (await (GET as any)({})) as Response;
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect(await res.json()).toEqual({ version: pkg.version, commit: process.env.SOURCE_COMMIT || null });
	});
});
