import { expect, test, type Browser } from '@playwright/test';
import { signInViaApi, waitForApp, freshEmail } from './helpers';

async function player(browser: Browser, name: string) {
	const context = await browser.newContext();
	await signInViaApi(context, { name, email: freshEmail(name.toLowerCase()) });
	return { context, page: await context.newPage() };
}

test('a Santa marks the present sent and the person they drew marks it received', async ({ browser }) => {
	const olive = await player(browser, 'Olive');
	const { page } = olive;
	await page.goto('/santa/new');
	await waitForApp(page);
	await page.getByLabel('Name').fill(`Office ${Date.now()}`);
	await page.getByRole('button', { name: 'Create Secret Santa' }).click();
	await expect(page).toHaveURL(/\/santa\/[0-9A-Za-z]{22}$/);
	const santaUrl = page.url();
	const joinLink = await page.getByLabel('Join link').inputValue();

	const others: Record<string, Awaited<ReturnType<typeof player>>> = {};
	for (const name of ['Pip', 'Rex']) {
		const p = await player(browser, name);
		await p.page.goto(joinLink);
		await waitForApp(p.page);
		await p.page.getByRole('button', { name: 'Count me in' }).click();
		await expect(p.page).toHaveURL(santaUrl);
		others[name] = p;
	}

	await page.reload();
	await page.getByRole('button', { name: 'Draw names' }).click();
	await page.getByRole('button', { name: 'Draw names' }).last().click();
	const buyingFor = (await page.getByText(/You're buying for/).innerText()).replace("You're buying for ", '').trim();
	const recipient = others[buyingFor].page;

	// Nothing to tick for the person drawn until their Santa says it's sent.
	await recipient.reload();
	await expect(recipient.getByRole('button', { name: "I've got my present" })).toHaveCount(0);

	const sent = page.getByRole('button', { name: "I've sent it" });
	await expect(sent).toHaveAttribute('aria-pressed', 'false');
	await sent.click();
	await expect(sent).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('.person', { hasText: buyingFor }).getByText('present sent')).toBeVisible();

	await recipient.reload();
	await expect(recipient.getByText('Your Santa says your present is on its way.')).toBeVisible();
	const got = recipient.getByRole('button', { name: "I've got my present" });
	await got.click();
	await expect(got).toHaveAttribute('aria-pressed', 'true');
	// Members who aren't organising don't see the per-person list.
	await expect(recipient.getByText('present received')).toHaveCount(0);

	await page.reload();
	await expect(page.getByText(`${buyingFor} says it's arrived.`)).toBeVisible();
	await expect(page.locator('.person', { hasText: buyingFor }).getByText('present received')).toBeVisible();
	await page.screenshot({ path: 'test-results/santa-gift-status.png', fullPage: true });
});
