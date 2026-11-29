import { expect, test } from '@playwright/test';
import { addWishViaUi, createListViaUi, signInViaApi, waitForApp } from './helpers';

test('What’s new: a guest hears about new items, the owner hears who opened it, and the badge clears', async ({ browser }) => {
	const ownerCtx = await browser.newContext();
	await signInViaApi(ownerCtx, { name: 'Olive Owner' });
	const owner = await ownerCtx.newPage();
	const id = await createListViaUi(owner, `Birthday ${Date.now()}`);
	await addWishViaUi(owner, 'Already there');
	await owner.getByRole('button', { name: 'Create a secret link' }).click();
	const link = await owner.getByLabel('Secret link').inputValue();

	const guestCtx = await browser.newContext();
	await signInViaApi(guestCtx, { name: 'Gus Guest' });
	const guest = await guestCtx.newPage();
	await guest.goto(link);
	await waitForApp(guest);
	await expect(guest).toHaveURL(new RegExp(`/lists/${id}$`));
	await guest.getByRole('button', { name: "I'll get it" }).click();
	await expect(guest.getByText("you're getting this")).toBeVisible();

	await addWishViaUi(owner, 'Brand new kite');

	// The guest: one new thing, the item added after they first opened it.
	await guest.goto('/lists');
	await expect(guest.getByRole('link', { name: "What's new (1 new)" })).toBeVisible();
	await guest.getByRole('link', { name: /What's new/ }).click();
	await expect(guest).toHaveURL(/\/activity$/);
	await expect(guest.getByText('Olive Owner added Brand new kite to')).toBeVisible();
	await expect(guest.getByText('Already there')).toHaveCount(0);
	await guest.getByRole('link', { name: 'My lists' }).click();
	await expect(guest.getByRole('link', { name: "What's new", exact: true })).toBeVisible();

	// The owner: Gus opened it, and not a word about the reservation.
	await owner.goto('/activity');
	await expect(owner.getByText(/Gus Guest opened your list/)).toBeVisible();
	await expect(owner.locator('main ul')).not.toContainText(/reserv|bought|getting/i);

	await ownerCtx.close();
	await guestCtx.close();
});
