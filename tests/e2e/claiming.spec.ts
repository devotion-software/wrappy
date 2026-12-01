import { expect, test, type Browser } from '@playwright/test';
import { addWishViaUi, createListViaUi, signInViaApi, waitForApp } from './helpers';

/** Owner makes a list with a secret link; returns the link and the owner's page. */
async function listWithLink(browser: Browser, wishes: string[]) {
	const ctx = await browser.newContext();
	await signInViaApi(ctx, { name: 'Olive Owner' });
	const page = await ctx.newPage();
	const id = await createListViaUi(page, `Christmas ${Date.now()}`);
	for (const w of wishes) await addWishViaUi(page, w);
	await page.getByRole('button', { name: 'Create a secret link' }).click();
	const link = await page.getByLabel('Secret link').inputValue();
	expect(link).toMatch(/\/s\/[0-9A-Za-z]{40}$/);
	return { ctx, page, id, link };
}

async function guest(browser: Browser, name: string) {
	const ctx = await browser.newContext();
	await signInViaApi(ctx, { name });
	return { ctx, page: await ctx.newPage() };
}

const row = (page: import('@playwright/test').Page, title: string) =>
	page.locator('.row').filter({ has: page.getByText(title, { exact: true }) });

test.describe('claiming gifts without spoiling the surprise', () => {
	test('a guest reserves then buys a wish; the owner never finds out', async ({ browser }) => {
		const owner = await listWithLink(browser, ['Teapot', 'Slippers']);
		const sam = await guest(browser, 'Sam Giver');

		await sam.page.goto(owner.link);
		await waitForApp(sam.page);
		await expect(sam.page).toHaveURL(new RegExp(`/lists/${owner.id}$`));
		await expect(sam.page.getByText("Olive can't see what you reserve or buy.")).toBeVisible();

		await row(sam.page, 'Teapot').getByRole('button', { name: "I'll get it" }).click();
		await expect(row(sam.page, 'Teapot').getByText("you're getting this")).toBeVisible();
		const announcer = sam.page.locator('[data-announcer]');
		await expect(announcer).toHaveText("You're getting Teapot.");
		await row(sam.page, 'Teapot').getByRole('button', { name: 'Mark as bought' }).click();
		await expect(row(sam.page, 'Teapot').getByRole('button', { name: 'Mark as bought' })).toHaveCount(0);
		await expect(announcer).toHaveText('Marked Teapot as bought.');

		// The owner sees nothing about it, even after reloading.
		await owner.page.reload();
		await expect(row(owner.page, 'Teapot')).toBeVisible();
		await expect(owner.page.getByText(/reserved|bought by|you're getting this/)).toHaveCount(0);
		// Nor does the data sent to their browser (they can still see that Sam opened the list).
		const html = await (await owner.ctx.request.get(`/lists/${owner.id}`)).text();
		expect(html).toMatch(/title:"Teapot".*?claims:\{mine:null,others:\[\],quantity:1,full:false,group:null\}/);
		expect(html).not.toMatch(/status:"(buying|bought)"/);

		// Another guest who came through the same link sees it's taken, and by whom.
		const priya = await guest(browser, 'Priya Friend');
		await priya.page.goto(owner.link);
		await waitForApp(priya.page);
		await expect(row(priya.page, 'Teapot').getByText('bought by Sam Giver')).toBeVisible();
		await expect(row(priya.page, 'Teapot').getByRole('button', { name: "I'll get it" })).toHaveCount(0);
		await expect(row(priya.page, 'Slippers').getByRole('button', { name: "I'll get it" })).toBeVisible();

		for (const c of [owner.ctx, sam.ctx, priya.ctx]) await c.close();
	});

	test('a guest can undo a reservation', async ({ browser }) => {
		const owner = await listWithLink(browser, ['Kite']);
		const sam = await guest(browser, 'Sam Undo');
		await sam.page.goto(owner.link);
		await waitForApp(sam.page);
		await row(sam.page, 'Kite').getByRole('button', { name: "I'll get it" }).click();
		await expect(row(sam.page, 'Kite').getByText("you're getting this")).toBeVisible();
		await row(sam.page, 'Kite').getByRole('button', { name: 'Undo' }).click();
		await expect(row(sam.page, 'Kite').getByRole('button', { name: "I'll get it" })).toBeVisible();
		await owner.ctx.close();
		await sam.ctx.close();
	});

	test('making a new secret link locks out people who used the old one', async ({ browser }) => {
		const owner = await listWithLink(browser, ['Mug']);
		const sam = await guest(browser, 'Sam Locked');
		await sam.page.goto(owner.link);
		await waitForApp(sam.page);
		await expect(sam.page.getByText('Mug')).toBeVisible();

		await owner.page.getByRole('button', { name: 'Make a new link' }).click();
		await expect(owner.page.getByLabel('Secret link')).not.toHaveValue(owner.link);

		expect((await sam.ctx.request.get(owner.link, { maxRedirects: 0 })).status()).toBe(404);
		expect((await sam.ctx.request.get(`/lists/${owner.id}`)).status()).toBe(404);
		await owner.ctx.close();
		await sam.ctx.close();
	});

	test('turning the link off shows a clear message to anyone using it', async ({ browser }) => {
		const owner = await listWithLink(browser, ['Socks']);
		await owner.page.getByRole('button', { name: 'Turn off link' }).click();
		await expect(owner.page.getByRole('button', { name: 'Create a secret link' })).toBeVisible();

		const anon = await browser.newContext();
		const page = await anon.newPage();
		const res = await page.goto(owner.link);
		expect(res?.status()).toBe(404);
		await expect(page.getByText('This link has been turned off')).toBeVisible();
		await anon.close();
		await owner.ctx.close();
	});

	test('an item wanted twice can be got by two people, then no one else', async ({ browser }) => {
		const owner = await listWithLink(browser, ['Candles']);
		// Set how many from the item page.
		await row(owner.page, 'Candles').getByRole('link', { name: 'Edit Candles' }).click();
		// Typed before the page's scripts load, the number is reset to 1 when they do.
		await expect(owner.page).toHaveURL(/\/items\//);
		await waitForApp(owner.page);
		await owner.page.getByLabel('How many?').fill('2');
		await owner.page.getByRole('button', { name: 'Save details' }).click();
		await expect(owner.page.getByText('Saved.')).toBeVisible();
		await owner.page.goto(`/lists/${owner.id}`);
		await expect(row(owner.page, 'Candles').getByText('wants 2')).toBeVisible();

		const people = [await guest(browser, 'Sam Giver'), await guest(browser, 'Priya Giver'), await guest(browser, 'Tom Late')];
		for (const p of people) {
			await p.page.goto(owner.link);
			await waitForApp(p.page);
		}
		const [sam, priya, tom] = people;
		await row(sam.page, 'Candles').getByRole('button', { name: "I'll get it" }).click();
		await expect(row(sam.page, 'Candles').getByText("you're getting this")).toBeVisible();

		await priya.page.reload();
		await waitForApp(priya.page);
		await expect(row(priya.page, 'Candles').getByText('1 of 2 taken')).toBeVisible();
		await row(priya.page, 'Candles').getByRole('button', { name: "I'll get it" }).click();
		await expect(row(priya.page, 'Candles').getByText("you're getting this")).toBeVisible();

		await tom.page.reload();
		await waitForApp(tom.page);
		await expect(row(tom.page, 'Candles').getByText('2 of 2 taken')).toBeVisible();
		await expect(row(tom.page, 'Candles').getByRole('button', { name: "I'll get it" })).toHaveCount(0);

		// The owner still can't tell.
		await owner.page.reload();
		await expect(row(owner.page, 'Candles').getByText(/taken|reserved|getting/)).toHaveCount(0);
		for (const c of [owner, ...people]) await c.ctx.close();
	});

	test('friends chip in towards a group gift until it is covered', async ({ browser }) => {
		const owner = await listWithLink(browser, ['Bike']);
		await row(owner.page, 'Bike').getByRole('link', { name: 'Edit Bike' }).click();
		await expect(owner.page).toHaveURL(/\/items\//);
		// "Saved." only shows when the form is sent by the page's scripts, so wait for them.
		await waitForApp(owner.page);
		await owner.page.getByLabel('Price').fill('80');
		await owner.page.getByLabel('Group gift: let people chip in towards it').check();
		await owner.page.getByRole('button', { name: 'Save details' }).click();
		await expect(owner.page.getByText('Saved.')).toBeVisible();

		const [sam, priya, tom] = [await guest(browser, 'Sam Giver'), await guest(browser, 'Priya Giver'), await guest(browser, 'Tom Late')];
		for (const p of [sam, priya, tom]) {
			await p.page.goto(owner.link);
			await waitForApp(p.page);
		}
		const chip = async (p: { page: import('@playwright/test').Page }, amount: string) => {
			await p.page.reload();
			await waitForApp(p.page);
			await row(p.page, 'Bike').getByLabel(/How much will you chip in/).fill(amount);
			await row(p.page, 'Bike').getByRole('button', { name: 'Chip in' }).click();
		};
		await chip(sam, '30');
		await expect(row(sam.page, 'Bike').getByText("you're chipping in £30")).toBeVisible();
		await chip(priya, '60');
		await expect(row(priya.page, 'Bike').getByText('Only £50 is left to chip in.')).toBeVisible();
		await chip(priya, '50');
		await expect(row(priya.page, 'Bike').getByText("you're chipping in £50")).toBeVisible();
		await expect(row(priya.page, 'Bike').getByText('Sam Giver £30')).toBeVisible();

		await tom.page.reload();
		await waitForApp(tom.page);
		await expect(row(tom.page, 'Bike').getByText('all chipped in')).toBeVisible();
		await expect(row(tom.page, 'Bike').getByRole('button', { name: 'Chip in' })).toHaveCount(0);

		// The owner sees it's a group gift, but nothing about who or how much.
		await owner.page.goto(`/lists/${owner.id}`);
		await expect(row(owner.page, 'Bike').getByText('group gift')).toBeVisible();
		await expect(row(owner.page, 'Bike').getByText(/chipped|£30|£50|Sam|Priya/)).toHaveCount(0);
		for (const c of [owner, sam, priya, tom]) await c.ctx.close();
	});
});

