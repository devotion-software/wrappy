import { expect, test } from '@playwright/test';
import { addWishViaUi, createListViaUi, signInViaApi, waitForApp } from './helpers';

test('you choose what your Santa sees in a dialog opened from the Santa page', async ({ context, page }) => {
	await signInViaApi(context, { name: 'Wren' });
	await createListViaUi(page, 'Birthday');
	await addWishViaUi(page, 'Teapot');

	await page.goto('/santa/new');
	await waitForApp(page);
	await page.getByLabel('Name').fill(`Book club ${Date.now()}`);
	await page.getByRole('button', { name: 'Create Secret Santa' }).click();
	await expect(page).toHaveURL(/\/santa\/[0-9A-Za-z]{22}$/);
	await waitForApp(page);

	// The list isn't on the page itself any more, just a button that opens it.
	const teapot = page.getByRole('button', { name: /Teapot/ });
	await expect(teapot).toBeHidden();
	await expect(page.getByText("You haven't chosen anything for your Santa to see yet.")).toBeVisible();

	await page.getByRole('button', { name: 'Choose what your Santa sees' }).click();
	const dialog = page.getByRole('dialog', { name: 'Your Santa list' });
	await expect(dialog).toBeVisible();
	await dialog.getByRole('button', { name: /Teapot/ }).click();
	// Ticking keeps the dialog open.
	await expect(dialog.getByRole('button', { name: /Teapot/ })).toHaveAttribute('aria-pressed', 'true');
	await expect(dialog.getByRole('link', { name: 'Open my Santa list (1)' })).toBeVisible();

	await dialog.getByRole('button', { name: 'Done' }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByText('Your Santa will see 1 item from your list.')).toBeVisible();
});
