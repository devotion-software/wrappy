import { expect, test, type Browser } from '@playwright/test';
import { addWishViaUi, createListViaUi, signInViaApi, waitForApp } from './helpers';

async function person(browser: Browser, name: string) {
	const ctx = await browser.newContext();
	await signInViaApi(ctx, { name });
	return { ctx, page: await ctx.newPage() };
}

const row = (page: import('@playwright/test').Page, title: string) =>
	page.locator('.row').filter({ has: page.getByText(title, { exact: true }) });

test('a present can be from more than one person on the list', async ({ browser }) => {
	const owner = await person(browser, 'Olive Owner');
	const id = await createListViaUi(owner.page, `Birthday ${Date.now()}`);
	await addWishViaUi(owner.page, 'Record player');
	await owner.page.getByRole('button', { name: 'Create a secret link' }).click();
	const link = await owner.page.getByLabel('Secret link').inputValue();

	// Alex opens the list first, so Sam can say it's from them too.
	const alex = await person(browser, 'Alex Partner');
	await alex.page.goto(link);
	await waitForApp(alex.page);

	const sam = await person(browser, 'Sam Giver');
	await sam.page.goto(link);
	await waitForApp(sam.page);
	const samRow = row(sam.page, 'Record player');
	await samRow.getByRole('button', { name: "I'll get it" }).click();
	await samRow.getByRole('button', { name: 'From someone else too?' }).click();
	await samRow.getByLabel('Alex Partner').check();
	await samRow.getByRole('button', { name: 'Save' }).click();
	await expect(samRow.getByText('from you & Alex Partner')).toBeVisible();
	await samRow.getByRole('button', { name: 'Mark as bought' }).click();
	await expect(samRow.getByRole('button', { name: 'Mark as bought' })).toHaveCount(0);

	await alex.page.reload();
	await expect(row(alex.page, 'Record player').getByText('bought by you & Sam Giver')).toBeVisible();

	// The owner sees nothing until they've received from either of them.
	await owner.page.goto(`/lists/${id}`);
	await expect(owner.page.getByText(/bought by/)).toHaveCount(0);
});

const extraRow = (page: import('@playwright/test').Page, title: string) =>
	page.locator('.extra').filter({ has: page.getByText(title, { exact: true }) });

test("something you got that isn't on the list can be from more than one person", async ({ browser }) => {
	const owner = await person(browser, 'Olive Owner');
	await createListViaUi(owner.page, `Christmas ${Date.now()}`);
	await owner.page.getByRole('button', { name: 'Create a secret link' }).click();
	const link = await owner.page.getByLabel('Secret link').inputValue();

	const alex = await person(browser, 'Alex Partner');
	await alex.page.goto(link);
	await waitForApp(alex.page);

	const sam = await person(browser, 'Sam Giver');
	await sam.page.goto(link);
	await waitForApp(sam.page);
	await sam.page.getByLabel(/something you got that isn't on the list/).fill('Woolly socks');
	await sam.page.getByRole('button', { name: 'I got this' }).click();
	const samRow = extraRow(sam.page, 'Woolly socks');
	await samRow.getByRole('button', { name: 'From someone else too?' }).click();
	await samRow.getByLabel('Alex Partner').check();
	await samRow.getByRole('button', { name: 'Save' }).click();
	await expect(samRow.getByText('bought by you & Alex Partner')).toBeVisible();

	await alex.page.reload();
	await expect(extraRow(alex.page, 'Woolly socks').getByText('bought by you & Sam Giver')).toBeVisible();
});
