import { expect, test } from '@playwright/test';
import { addWishViaUi, createListViaUi, freshEmail, latestEmail, otpFor, signInViaApi, waitForApp } from './helpers';

test.describe('wish lists', () => {
	test('the owner builds a list, and it shows on their lists page', async ({ page, context }) => {
		await signInViaApi(context);
		const title = `Birthday ${Date.now()}`;
		await createListViaUi(page, title);
		await addWishViaUi(page, 'Hand-knitted scarf');
		await addWishViaUi(page, 'Film camera');
		await expect(page.getByText('2 items')).toBeVisible();
		// Enter adds it and leaves you in the input, ready for the next one.
		await waitForApp(page);
		const input = page.getByLabel('Add an item');
		await input.fill('Woolly hat');
		await input.press('Enter');
		await expect(page.getByText('Woolly hat', { exact: true })).toBeVisible();
		await expect(input).toHaveValue('');
		await expect(input).toBeFocused();
		// Screen readers are told it worked.
		await expect(page.locator('[data-announcer]')).toHaveText('Added Woolly hat.');

		await page.goto('/lists');
		await expect(page.getByText(title)).toBeVisible();

		// Every wish also lands in the owner's library.
		await page.goto('/items');
		await expect(page.getByText('Hand-knitted scarf')).toBeVisible();
		await expect(page.getByText('Film camera')).toBeVisible();
	});

	test('pasting a whole list into the add input previews it, then adds every item', async ({ page, context }) => {
		await signInViaApi(context);
		await createListViaUi(page, `Paste ${Date.now()}`);
		await expect(page.getByRole('button', { name: 'Paste a list' })).toHaveCount(0);

		await waitForApp(page);
		const input = page.getByLabel('Add an item');
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await page.evaluate(() => navigator.clipboard.writeText('- [ ] Cosy socks\n- [ ] A good book £12\n- [ ] Tea'));
		await input.focus();
		await page.keyboard.press('ControlOrMeta+V');
		await expect(input).toHaveValue('');
		await expect(page.getByText('3 items found')).toBeVisible();
		await page.getByRole('button', { name: 'Add 3 items' }).click();
		await expect(page.getByText(/Added 3 items to Paste/)).toBeVisible();
		for (const t of ['Cosy socks', 'A good book', 'Tea']) await expect(page.getByText(t, { exact: true }).first()).toBeVisible();
	});

	test('a private list is invisible to strangers and signed-out visitors', async ({ page, context, browser }) => {
		await signInViaApi(context);
		const id = await createListViaUi(page, `Private ${Date.now()}`);

		// Signed out: sent to sign in (an invitee may not have an account yet), with nothing from the list.
		const anon = await browser.newContext();
		const res = await anon.request.get(`/lists/${id}`, { maxRedirects: 0 });
		expect(res.status()).toBe(303);
		expect(res.headers()['location']).toBe(`/signin?next=${encodeURIComponent(`/lists/${id}`)}`);
		expect(await res.text()).not.toContain('Private ');

		const strangerCtx = await browser.newContext();
		await signInViaApi(strangerCtx);
		expect((await strangerCtx.request.get(`/lists/${id}`)).status()).toBe(404);
		await anon.close();
		await strangerCtx.close();
	});

	test('a public list can be read without signing in, and a new guest reserves without leaving it', async ({ page, context, browser }) => {
		await signInViaApi(context);
		const title = `Public ${Date.now()}`;
		const id = await createListViaUi(page, title, 'public');
		await addWishViaUi(page, 'Board game');

		const anon = await browser.newContext();
		const guest = await anon.newPage();
		await guest.goto(`/lists/${id}`);
		await expect(guest.getByRole('heading', { level: 1, name: title })).toBeVisible();
		await expect(guest.getByText('Board game')).toBeVisible();
		await waitForApp(guest);
		await guest.getByRole('button', { name: "I'll get it" }).click();

		const dialog = guest.getByRole('dialog');
		await expect(dialog.getByRole('heading', { name: 'Reserve Board game' })).toBeVisible();
		const email = freshEmail('guest');
		const sent = new Date(Date.now() - 1000);
		await dialog.getByLabel('Email').fill(email);
		await dialog.getByRole('button', { name: 'Email me a code' }).click();
		await dialog.getByLabel('Code').fill(await otpFor(email, sent));
		await dialog.getByRole('button', { name: 'Log in' }).click();
		// A brand-new account says who it is first: other guests see who's getting what.
		await dialog.getByLabel('Your name').fill('Nina Newcomer');
		await dialog.getByRole('button', { name: 'Continue' }).click();

		await expect(dialog).toBeHidden();
		await expect(guest).toHaveURL(new RegExp(`/lists/${id}$`));
		await expect(guest.getByText("you're getting this")).toBeVisible();
		await anon.close();
	});

	test('a guest with an account signs in from a secret link and reserves straight away', async ({ page, context, browser }) => {
		await signInViaApi(context);
		const id = await createListViaUi(page, `Secret ${Date.now()}`);
		await addWishViaUi(page, 'Teapot');
		await page.getByRole('button', { name: 'Create a secret link' }).click();
		const link = await page.getByLabel('Secret link').inputValue();

		// They already have an account (with a name) from before.
		const email = freshEmail('known');
		const before = await browser.newContext();
		await signInViaApi(before, { email, name: 'Kim Known' });
		await before.close();
		// otpFor allows a second of clock slack, so let that first code's email fall outside it.
		await new Promise((r) => setTimeout(r, 1100));

		const anon = await browser.newContext();
		const guest = await anon.newPage();
		await guest.goto(link);
		await waitForApp(guest);
		await expect(guest).toHaveURL(new RegExp(`/lists/${id}$`));
		await waitForApp(guest);
		await guest.getByRole('button', { name: "I'll get it" }).click();
		const dialog = guest.getByRole('dialog');
		const sent = new Date(Date.now() - 1000);
		await dialog.getByLabel('Email').fill(email);
		await dialog.getByRole('button', { name: 'Email me a code' }).click();
		await dialog.getByLabel('Code').fill(await otpFor(email, sent));
		await dialog.getByRole('button', { name: 'Log in' }).click();

		await expect(dialog).toBeHidden();
		await expect(guest.getByText("you're getting this")).toBeVisible();
		await anon.close();
	});

	test('if someone reserves it while you sign in, you’re told on the row', async ({ page, context, browser }) => {
		await signInViaApi(context);
		const id = await createListViaUi(page, `Race ${Date.now()}`, 'public');
		await addWishViaUi(page, 'Kite');

		const anon = await browser.newContext();
		const guest = await anon.newPage();
		await guest.goto(`/lists/${id}`);
		await waitForApp(guest);
		await guest.getByRole('button', { name: "I'll get it" }).click();
		const dialog = guest.getByRole('dialog');
		const email = freshEmail('slow');
		const sent = new Date(Date.now() - 1000);
		await dialog.getByLabel('Email').fill(email);
		await dialog.getByRole('button', { name: 'Email me a code' }).click();
		const code = await otpFor(email, sent);

		// Meanwhile someone else gets it.
		const fastCtx = await browser.newContext();
		await signInViaApi(fastCtx, { name: 'Fran Fast' });
		const fast = await fastCtx.newPage();
		await fast.goto(`/lists/${id}`);
		await waitForApp(fast);
		await fast.getByRole('button', { name: "I'll get it" }).click();
		await expect(fast.getByText("you're getting this")).toBeVisible();

		await dialog.getByLabel('Code').fill(code);
		await dialog.getByRole('button', { name: 'Log in' }).click();
		await dialog.getByLabel('Your name').fill('Sid Slow');
		await dialog.getByRole('button', { name: 'Continue' }).click();
		await expect(dialog).toBeHidden();
		await expect(guest.getByText('Someone else got there first.')).toBeVisible();
		await anon.close();
		await fastCtx.close();
	});

	test('inviting someone by email sends them a link to the list', async ({ page, context }) => {
		await signInViaApi(context, { name: 'Alex Owner' });
		const title = `Invite ${Date.now()}`;
		await createListViaUi(page, title);
		const friend = freshEmail('friend');
		await page.getByLabel('Invite by email').fill(friend);
		await page.getByRole('button', { name: 'Invite' }).click();
		await expect(page.getByText(friend)).toBeVisible();

		const mail = await latestEmail(friend, { subject: /shared a wish list/ });
		expect(mail.subject).toBe('Alex Owner shared a wish list with you');
		expect(mail.text).toContain(title);
	});
});

test('list rows are in the server-rendered page, not only after scripts load', async ({ browser }) => {
	const ctx = await browser.newContext();
	await signInViaApi(ctx, { name: 'Meg Owner' });
	const page = await ctx.newPage();
	const listId = await createListViaUi(page, 'Server rendered', 'private');
	await addWishViaUi(page, 'Teapot');

	// Same session with JavaScript off: what a slow phone shows before the app starts.
	const noJs = await browser.newContext({ javaScriptEnabled: false, storageState: await ctx.storageState() });
	const plain = await noJs.newPage();
	await plain.goto(`/lists/${listId}`);
	await expect(plain.getByText('Teapot', { exact: true })).toBeVisible();
	await expect(plain.getByText('Nothing here yet')).toHaveCount(0);
	await noJs.close();
	await ctx.close();
});
