import { expect, test } from '@playwright/test';
import { freshEmail, signInViaApi, waitForApp } from './helpers';

test('the organiser makes someone an admin, who can then run the Secret Santa but not delete it', async ({ browser }) => {
	const olive = await browser.newContext();
	await signInViaApi(olive, { name: 'Olive', email: freshEmail('olive') });
	const page = await olive.newPage();
	await page.goto('/santa/new');
	await waitForApp(page);
	await page.getByLabel('Name').fill(`Family ${Date.now()}`);
	await page.getByRole('button', { name: 'Create Secret Santa' }).click();
	await expect(page).toHaveURL(/\/santa\/[0-9A-Za-z]{22}$/);
	const santaUrl = page.url();
	const joinLink = await page.getByLabel('Join link').inputValue();

	const pipCtx = await browser.newContext();
	await signInViaApi(pipCtx, { name: 'Pip', email: freshEmail('pip') });
	const pip = await pipCtx.newPage();
	await pip.goto(joinLink);
	await waitForApp(pip);
	await pip.getByRole('button', { name: 'Count me in' }).click();
	await expect(pip).toHaveURL(santaUrl);
	await expect(pip.getByRole('button', { name: 'Draw names' })).toHaveCount(0);

	await page.reload();
	await waitForApp(page);
	await page.getByRole('button', { name: 'Make Pip an admin' }).click();
	await expect(page.getByRole('button', { name: 'Remove Pip as admin' })).toBeVisible();

	await pip.reload();
	await waitForApp(pip);
	await expect(pip.getByText("You're helping Olive organise")).toBeVisible();
	await expect(pip.getByRole('button', { name: 'Draw names' })).toBeVisible();
	await expect(pip.getByLabel('Join link')).toBeVisible();
	await pip.getByRole('button', { name: 'Edit details' }).click();
	await expect(pip.getByRole('button', { name: 'Save' })).toBeVisible();
	await expect(pip.getByRole('button', { name: 'Delete this Secret Santa' })).toHaveCount(0);
	await expect(pip.getByRole('button', { name: /admin/ })).toHaveCount(0);
});
