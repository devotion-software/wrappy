import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { addWishViaUi, createListViaUi, signInViaApi, waitForApp } from './helpers';

test('a guest downloads their data, then deletes their account keeping the present they reserved', async ({ browser }) => {
	const ownerCtx = await browser.newContext();
	await signInViaApi(ownerCtx, { name: 'Olly Owner' });
	const owner = await ownerCtx.newPage();
	const listId = await createListViaUi(owner, `Birthday ${Date.now()}`, 'public');
	await addWishViaUi(owner, 'Teapot');

	const ginaCtx = await browser.newContext();
	await signInViaApi(ginaCtx, { name: 'Gina Giver' });
	const gina = await ginaCtx.newPage();
	await gina.goto(`/lists/${listId}`);
	await waitForApp(gina);
	await gina.getByRole('button', { name: "I'll get it" }).click();
	await expect(gina.getByText("you're getting this")).toBeVisible();

	await gina.goto('/account');
	await waitForApp(gina);
	const download = gina.waitForEvent('download');
	await gina.getByRole('link', { name: 'Download my data' }).click();
	const file = await (await download).path();
	const data = JSON.parse(await readFile(file, 'utf8'));
	expect(data.account.name).toBe('Gina Giver');
	expect(data.presentsImGiving).toEqual([expect.objectContaining({ title: 'Teapot', for: 'Olly Owner' })]);

	await expect(gina.getByText("You're getting 1 present for other people")).toBeVisible();
	await gina.getByLabel(/Keep it/).check();
	await gina.getByRole('button', { name: 'Delete my account' }).click();
	await gina.getByRole('dialog').getByRole('button', { name: 'Delete my account' }).click();
	await expect(gina).toHaveURL(/\/goodbye$/);
	await expect(gina.getByRole('heading', { name: 'Account deleted' })).toBeVisible();

	// Signed out for good.
	await gina.goto('/lists');
	await expect(gina).toHaveURL(/\/signin/);

	// The teapot is still taken, so nobody else buys it.
	const samCtx = await browser.newContext();
	await signInViaApi(samCtx, { name: 'Sam' });
	const sam = await samCtx.newPage();
	await sam.goto(`/lists/${listId}`);
	await expect(sam.getByText('reserved by Deleted account')).toBeVisible();
	await expect(sam.getByRole('button', { name: "I'll get it" })).toHaveCount(0);

	for (const c of [ownerCtx, ginaCtx, samCtx]) await c.close();
});
