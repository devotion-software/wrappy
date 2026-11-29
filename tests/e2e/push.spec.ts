import { expect, test } from '@playwright/test';
import { signInViaApi, waitForApp } from './helpers';

/**
 * Headless Chromium has no push service to subscribe to (and always says notifications are
 * blocked), so stand in for the permission and the browser's PushManager with one that hands out a subscription on Google's push service (remembered across
 * reloads, like a real one). Everything from there on (our API, the database, the toggle) is real.
 */
const fakePushManager = () => {
	const KEY = 'fake-push-endpoint';
	Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
	Notification.requestPermission = async () => 'granted';
	const make = (endpoint: string) => ({
		endpoint,
		toJSON: () => ({ endpoint, keys: { p256dh: `B${'A'.repeat(86)}`, auth: 'A'.repeat(22) } }),
		unsubscribe: async () => {
			localStorage.removeItem(KEY);
			return true;
		}
	});
	PushManager.prototype.getSubscription = async function () {
		const e = localStorage.getItem(KEY);
		return (e ? make(e) : null) as unknown as PushSubscription;
	};
	PushManager.prototype.subscribe = async function () {
		const e = `https://fcm.googleapis.com/fcm/send/e2e-${Math.random().toString(36).slice(2)}`;
		localStorage.setItem(KEY, e);
		return make(e) as unknown as PushSubscription;
	};
};

test('notifications can be turned on and off for a device on the account page', async ({ context, page }) => {
	await context.addInitScript(fakePushManager);
	await signInViaApi(context, { name: 'Nora Notify' });

	await page.goto('/account');
	await waitForApp(page);
	await page.getByRole('button', { name: 'Turn on for this device' }).click();
	await expect(page.getByText('On for this device')).toBeVisible();
	await expect(page.locator('[data-announcer]')).toHaveText('Notifications are on for this device.');

	// The server remembers it: still on after a reload.
	await page.reload();
	await waitForApp(page);
	await expect(page.getByText('On for this device')).toBeVisible();

	await page.getByRole('button', { name: 'Turn off' }).click();
	await expect(page.getByRole('button', { name: 'Turn on for this device' })).toBeVisible();
	await page.reload();
	await waitForApp(page);
	await expect(page.getByRole('button', { name: 'Turn on for this device' })).toBeVisible();
});

test('the push API only takes subscriptions from real push services, from signed-in people', async ({ context, request }) => {
	expect((await request.post('/api/push', { data: { subscription: {} } })).status()).toBe(401);
	await signInViaApi(context);
	const api = context.request;
	const keys = { p256dh: `B${'A'.repeat(86)}`, auth: 'A'.repeat(22) };
	const bad = await api.post('/api/push', { data: { subscription: { endpoint: 'https://169.254.169.254/latest', keys } } });
	expect(bad.status()).toBe(400);
	const form = await api.post('/api/push', { form: { subscription: 'x' } });
	expect(form.status()).toBe(415);
	const ok = await api.post('/api/push', { data: { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/e2e-api', keys } } });
	expect(ok.status()).toBe(200);
});
