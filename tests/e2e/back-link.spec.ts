import { expect, test } from '@playwright/test';
import { addWishViaUi, createListViaUi, signInViaApi } from './helpers';

// A friend's list opened from your own lists page goes back there, not to the friend's profile.
test("a friend's list goes back to the page you opened it from", async ({ browser }) => {
	const ownerCtx = await browser.newContext();
	const guestCtx = await browser.newContext();
	await signInViaApi(ownerCtx, { name: 'Meg Owner' });
	await signInViaApi(guestCtx, { name: 'Sam Guest' });
	const owner = await ownerCtx.newPage();
	const guest = await guestCtx.newPage();

	const listId = await createListViaUi(owner, 'Birthday', 'public');
	await addWishViaUi(owner, 'Wool scarf');

	// Opening it once puts it under Friends' lists.
	await guest.goto(`/lists/${listId}`);
	await guest.goto('/lists');
	await guest.locator('.friend', { hasText: 'Birthday' }).getByRole('link', { name: 'Open' }).click();
	await expect(guest).toHaveURL(new RegExp(`/lists/${listId}$`));
	const back = guest.locator('a.back');
	await expect(back).toHaveText('My lists');

	// Still true after looking at one of its items.
	await guest.getByRole('link', { name: 'Wool scarf' }).click();
	// Wait for the item page, or the click below can land on the list's own back link.
	await expect(guest).toHaveURL(new RegExp(`/lists/${listId}/items/`));
	await guest.locator('a.back').click();
	await expect(guest).toHaveURL(new RegExp(`/lists/${listId}$`));
	await expect(back).toHaveText('My lists');
	await back.click();
	await expect(guest).toHaveURL(/\/lists$/);

	await ownerCtx.close();
	await guestCtx.close();
});
