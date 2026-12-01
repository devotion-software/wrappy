import { expect, test, type Browser } from '@playwright/test';
import { signInViaApi, waitForApp } from './helpers';

const SHOTS = process.env.SANTA_SHOTS;

async function player(browser: Browser, name: string) {
	const context = await browser.newContext();
	await signInViaApi(context, { name });
	return { context, page: await context.newPage() };
}

test('a Secret Santa that needs addresses shows each one only to whoever drew that person', async ({ browser }) => {
	const olive = await player(browser, 'Olive');
	const { page } = olive;
	await page.goto('/santa/new');
	await waitForApp(page);
	await page.getByLabel('Name').fill('Posted presents');
	await page.getByLabel('Ask everyone for their address').check();
	await page.getByRole('button', { name: 'Create Secret Santa' }).click();
	await expect(page).toHaveURL(/\/santa\/[0-9A-Za-z]{22}$/);
	const santaUrl = page.url();

	// The organiser takes part too, so they're asked for an address before anything else.
	await expect(page.getByText('This Secret Santa needs your postal address')).toBeVisible();
	await page.getByLabel('Your address').fill('1 Holly Lane\nLeeds');
	await page.getByRole('button', { name: 'Save address' }).click();
	await expect(page.getByText('Your Santa will post to')).toBeVisible();
	if (SHOTS) await page.screenshot({ path: `${SHOTS}/1-organiser.png`, fullPage: true });
	const joinLink = await page.getByLabel('Join link').inputValue();

	const addresses: Record<string, string> = { Olive: '1 Holly Lane\nLeeds' };
	for (const [name, address] of [
		['Pip', '22 Ivy Road\nYork'],
		['Rex', '3 Fir Court\nHull']
	] as const) {
		const p = await player(browser, name);
		await p.page.goto(joinLink);
		await waitForApp(p.page);
		await p.page.getByLabel('Your address for posting presents').fill(address);
		if (SHOTS && name === 'Pip') await p.page.screenshot({ path: `${SHOTS}/2-join.png`, fullPage: true });
		await p.page.getByRole('button', { name: 'Count me in' }).click();
		await expect(p.page).toHaveURL(santaUrl);
		await expect(p.page.getByText('Your Santa will post to')).toBeVisible();
		addresses[name] = address;
		await p.context.close();
	}

	await page.reload();
	await page.getByRole('button', { name: 'Draw names' }).click();
	await page.getByRole('button', { name: 'Draw names' }).last().click();
	await expect(page.getByText(/You're buying for/)).toBeVisible();
	const recipient = (await page.getByText(/You're buying for/).innerText()).replace("You're buying for ", '').trim();
	await expect(page.getByText('Send it to')).toBeVisible();
	await expect(page.locator('.address').first()).toHaveText(addresses[recipient]);
	if (SHOTS) await page.screenshot({ path: `${SHOTS}/3-drawn.png`, fullPage: true });
	await olive.context.close();
});
