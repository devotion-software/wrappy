import { expect, test, type Browser } from '@playwright/test';
import { latestEmail, signInViaApi, waitForApp, freshEmail } from './helpers';

async function player(browser: Browser, name: string) {
	const context = await browser.newContext();
	const email = freshEmail(name.toLowerCase());
	await signInViaApi(context, { name, email });
	return { context, email, page: await context.newPage() };
}

test('a Secret Santa message is only on the site, and its sender can delete it', async ({ browser }) => {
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
	const recipient = others[buyingFor];

	const sentAt = new Date(Date.now() - 1000);
	await page.locator('#messages').scrollIntoViewIfNeeded();
	const toRecipient = page.locator('.thread').first();
	await toRecipient.getByRole('textbox').fill('What size gloves do you wear?');
	await toRecipient.getByRole('button', { name: 'Send' }).click();
	await expect(toRecipient.getByText('What size gloves do you wear?')).toBeVisible();

	// The email says there's a message and links to it, without the message.
	const mail = await latestEmail(recipient.email, { subject: /a message from your Secret Santa/, after: sentAt });
	expect(mail.text).toContain(`Read it on Wrappy: ${santaUrl}#messages`);
	expect(mail.text).not.toContain('gloves');

	// Olive takes it back; it's gone for the recipient too.
	await toRecipient.getByRole('button', { name: 'Delete this message' }).click();
	await page.getByRole('button', { name: 'Delete', exact: true }).click();
	await expect(toRecipient.getByText('What size gloves do you wear?')).toHaveCount(0);
	await recipient.page.reload();
	await expect(recipient.page.getByText('What size gloves do you wear?')).toHaveCount(0);
});
