import { isRedirect } from '@sveltejs/kit';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const R2 = 'https://acct.r2.cloudflarestorage.com';
const presignGet = vi.fn();

vi.mock('#lib/server/storage', () => ({
	usingR2: true,
	R2_ORIGIN: R2,
	presignGet: (...args: unknown[]) => presignGet(...args),
	readLocal: vi.fn()
}));

const { GET } = await import('./+server');

const KEY = 'items/AAAAAAAAAAAAAAAAAAAAAA/BBBBBBBBBBBBBBBBBBBBBB-thumb.webp';
const call = (key = KEY) =>
	Promise.resolve(GET({ params: { key }, setHeaders: vi.fn() } as any)).then(
		() => null,
		(e: unknown) => e
	);

describe('GET /img/[...key] with R2', () => {
	beforeEach(() => presignGet.mockReset());

	it('redirects to the presigned R2 URL', async () => {
		const signed = `${R2}/wrappy/${KEY}?X-Amz-Signature=abc`;
		presignGet.mockResolvedValue(signed);
		const thrown = await call();
		expect(isRedirect(thrown)).toBe(true);
		expect(thrown).toMatchObject({ status: 302, location: signed });
	});

	it('refuses to redirect anywhere other than the R2 origin', async () => {
		presignGet.mockResolvedValue('https://evil.example/x.webp');
		const thrown = await call();
		expect(isRedirect(thrown)).toBe(false);
		expect(String(thrown)).toMatch(/redirect_external_not_in_allowlist/);
	});

	it('404s for keys we did not generate', async () => {
		const thrown = await call('items/../secret.webp');
		expect(thrown).toMatchObject({ status: 404 });
		expect(presignGet).not.toHaveBeenCalled();
	});
});
