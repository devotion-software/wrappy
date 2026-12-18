import { expect, test } from '@playwright/test';
import { waitForApp } from './helpers';

test.describe('platform', () => {
	test('health check reports the database is reachable', async ({ request }) => {
		const res = await request.get('/healthz');
		expect(res.status()).toBe(200);
		expect(await res.json()).toEqual({ ok: true, status: 'ok' });
		expect(res.headers()['cache-control']).toBe('no-store');
	});

	test('pages are served with security headers and a CSP', async ({ request }) => {
		const res = await request.get('/signin');
		const h = res.headers();
		expect(h['x-content-type-options']).toBe('nosniff');
		expect(h['x-frame-options']).toBe('DENY');
		expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin');
		expect(h['permissions-policy']).toContain('camera=()');
		const csp = h['content-security-policy'] ?? '';
		expect(csp).toContain("frame-ancestors 'none'");
		expect(csp).toContain("object-src 'none'");
	});

	test('unknown pages, profiles and images 404', async ({ request }) => {
		expect((await request.get('/u/nobody-has-this-name-zz')).status()).toBe(404);
		expect((await request.get('/lists/doesnotexist0000000000')).status()).toBe(404);
		expect((await request.get('/img/../../etc/passwd')).status()).toBe(404);
		expect((await request.get('/s/not-a-real-token')).status()).toBe(404);
	});

	test('the landing page loads for signed-out visitors without console errors @mobile', async ({ page }) => {
		const errors: string[] = [];
		page.on('pageerror', (e) => errors.push(e.message));
		page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
		const res = await page.goto('/');
		expect(res?.status()).toBe(200);
		await expect(page).toHaveTitle(/Wrappy/);
		expect(errors).toEqual([]);
	});

	test('on a phone, the landing header fits on one line and nothing scrolls sideways @mobile', async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 700 });
		await page.goto('/');
		await waitForApp(page);
		const header = page.locator('header.top');
		const logIn = header.getByRole('link', { name: 'Log in' });
		const start = header.getByRole('link', { name: 'Start a list' });
		await expect(logIn).toBeVisible();
		await expect(start).toBeVisible();
		await expect(header.getByRole('link', { name: 'How it works' })).toBeHidden();
		const [a, b] = [await logIn.boundingBox(), await start.boundingBox()];
		expect(Math.abs(a!.y + a!.height / 2 - (b!.y + b!.height / 2))).toBeLessThan(4);
		// Once the hero has finished popping in.
		await page.waitForTimeout(1200);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
	});

	test('the site can be installed: manifest, icons and an offline page', async ({ page, request }) => {
		await page.goto('/');
		const href = await page.locator('link[rel="manifest"]').getAttribute('href');
		const manifest = await (await request.get(href!)).json();
		expect(manifest).toMatchObject({ name: 'Wrappy', display: 'standalone', start_url: '/lists', share_target: { action: '/add', method: 'GET' } });
		for (const icon of manifest.icons) {
			const res = await request.get(icon.src);
			expect(res.status(), icon.src).toBe(200);
			expect(res.headers()['content-type']).toBe('image/png');
		}
		expect((await request.get('/icons/apple-touch-icon.png')).status()).toBe(200);
		expect((await request.get('/offline.html')).status()).toBe(200);
	});
});
