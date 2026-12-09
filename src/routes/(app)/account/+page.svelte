<script lang="ts">
	import { enhance } from '$app/forms';
	import { ask, askFirst } from '#lib/confirm.svelte';
	import { app } from '#lib/ready.svelte';
	import { onMount } from 'svelte';
	import { authClient } from '#lib/auth-client';
	import Sheet from '#lib/components/ui/Sheet.svelte';
	import PushToggle from '#lib/components/PushToggle.svelte';
	import Icon from '#lib/components/ui/Icon.svelte';
	import { CURRENCIES, MONTHS, birthdayLabel, plural } from '#lib/format';

	let { data, form } = $props();
	const bMonth = $derived(data.about?.birthday ? Number(data.about.birthday.slice(0, 2)) : 0);
	const bDay = $derived(data.about?.birthday ? Number(data.about.birthday.slice(3)) : 0);
	/** Lists the birthday could still go on. */
	const birthdayTargets = $derived(data.birthdayLists.filter((l) => !l.hasBirthday));
	let passkeys = $state<{ id: string; name?: string | null; createdAt?: Date | string | null }[]>([]);
	let note = $state('');

	async function loadPasskeys() {
		const res = await authClient.passkey.listUserPasskeys();
		passkeys = (res.data ?? []) as typeof passkeys;
	}
	onMount(loadPasskeys);

	async function add() {
		note = '';
		const res = await authClient.passkey.addPasskey();
		note = res?.error ? "The passkey wasn't saved. Try again." : 'Passkey added.';
		await loadPasskeys();
	}
	async function remove(id: string) {
		if (!(await ask('Remove this passkey? You can still log in with an email code.', { yes: 'Remove' }))) return;
		await authClient.passkey.deletePasskey({ id });
		await loadPasskeys();
	}
</script>

<svelte:head><title>Account — Wrappy</title></svelte:head>

<main class="container page">
	<h1 class="hand">Account</h1>
	<Sheet tape margin={50} padding="36px 32px 30px 72px" class="sheet">
		<form method="POST" action="?/profile" class="stack" use:enhance={() => async ({ update }) => update({ reset: false })}>
			<div class="field">
				<label for="name">Your name</label>
				<input id="name" name="name" class="line-input" required maxlength="60" value={data.user?.name ?? ''} />
			</div>
			<div class="field">
				<label for="username">Username</label>
				<div class="handle-row">
					<span class="at write">@</span>
					<input id="username" name="username" class="line-input" autocapitalize="none" spellcheck="false" maxlength="30" value={data.user?.username ?? ''} />
				</div>
				<p class="meta">
					{#if data.user?.username}Your profile: <a href="/u/{data.user.username}">/u/{data.user.username}</a>{:else}Pick one so friends can find your public lists.{/if}
				</p>
			</div>
			<div class="field">
				<input type="hidden" name="findableField" value="1" />
				<label class="check-row">
					<input type="checkbox" name="findable" checked={data.findable} />
					<span>Let people find me by name in Friends search</span>
				</label>
				<p class="meta">
					{#if data.user?.username}Turned off, people can still find you by typing your exact @username.{:else}Turned off, nobody can find you in search until you pick a username and they type it exactly.{/if}
				</p>
			</div>
			<div class="field">
				<label for="currency">Currency</label>
				<select id="currency" name="currency" class="line-input select">
					{#each CURRENCIES as c (c)}<option value={c} selected={(data.user?.currency ?? 'GBP') === c}>{c}</option>{/each}
				</select>
				<p class="meta">New items and Secret Santas start in this currency. You can still change it on each one.</p>
			</div>
			<div class="field">
				<span class="label">Email</span>
				<p class="write email">{data.user?.email}</p>
			</div>
			{#if form?.error}<p class="field-error" role="alert">{form.error}</p>{/if}
			{#if form?.usernameError}<p class="field-error" role="alert">{form.usernameError}</p>{/if}
			<div class="row-actions">
				<button class="btn btn-dark btn-md">Save</button>
				{#if form?.saved}<span class="meta" role="status">Saved.</span>{/if}
			</div>
		</form>
	</Sheet>

	<Sheet margin={false} padding="24px">
		<h2 class="hand h2" id="about">About me</h2>
		<p class="copy">
			Help friends choose: sizes, colours you love, things you'd rather not get. Anyone who can see one of your lists sees this.
			Leave out anything you like.
		</p>
		<form method="POST" action="?/about" class="stack" use:enhance={() => async ({ update }) => update({ reset: false })}>
			<div class="field">
				<label for="about-sizes">Sizes</label>
				<input id="about-sizes" name="sizes" class="line-input" maxlength="300" placeholder="Clothes M, shoes 6, ring L" value={data.about?.sizes ?? ''} />
			</div>
			<div class="field">
				<label for="about-colours">Favourite colours</label>
				<input id="about-colours" name="colours" class="line-input" maxlength="200" placeholder="Forest green, mustard" value={data.about?.colours ?? ''} />
			</div>
			<div class="field">
				<label for="about-likes">Things I love</label>
				<textarea id="about-likes" name="likes" class="line-input area" maxlength="600" rows="2" placeholder="Board games, anything lemon, hiking">{data.about?.likes ?? ''}</textarea>
			</div>
			<div class="field">
				<label for="about-avoid">Best avoided</label>
				<textarea id="about-avoid" name="avoid" class="line-input area" maxlength="600" rows="2" placeholder="Scented candles, more mugs">{data.about?.avoid ?? ''}</textarea>
			</div>
			<fieldset class="field birthday">
				<legend class="label">Birthday <span class="opt">(day and month only)</span></legend>
				<div class="birthday-row">
					<label for="about-day" class="sr-only">Day</label>
					<select id="about-day" name="birthdayDay" class="line-input select">
						<option value="" selected={!bDay}>Day</option>
						{#each Array.from({ length: 31 }, (_, i) => i + 1) as d (d)}<option value={d} selected={d === bDay}>{d}</option>{/each}
					</select>
					<label for="about-month" class="sr-only">Month</label>
					<select id="about-month" name="birthdayMonth" class="line-input select">
						<option value="" selected={!bMonth}>Month</option>
						{#each MONTHS as m, i (m)}<option value={i + 1} selected={i + 1 === bMonth}>{m}</option>{/each}
					</select>
				</div>
			</fieldset>
			{#if form?.aboutError}<p class="field-error" role="alert">{form.aboutError}</p>{/if}
			<div class="row-actions">
				<button class="btn btn-dark btn-md">Save</button>
				{#if form?.aboutSaved}<span class="meta" role="status">Saved.</span>{/if}
			</div>
		</form>

		{#if data.about?.birthday && birthdayTargets.length}
			<form method="POST" action="?/birthdayOccasion" class="birthday-list" use:enhance>
				<p class="copy">
					Put your birthday ({birthdayLabel(data.about.birthday)}) on a list? Friends can say a present is for it, and you'll open those
					separately.
				</p>
				<div class="row-actions">
					{#if birthdayTargets.length > 1}
						<label for="birthday-list" class="sr-only">Which list</label>
						<select id="birthday-list" name="listId" class="line-input select">
							{#each birthdayTargets as l (l.id)}<option value={l.id}>{l.title}</option>{/each}
						</select>
					{:else}
						<input type="hidden" name="listId" value={birthdayTargets[0].id} />
					{/if}
					<button class="btn btn-outline">Add to {birthdayTargets.length > 1 ? 'list' : birthdayTargets[0].title}</button>
				</div>
				{#if form?.birthdayError}<p class="field-error" role="alert">{form.birthdayError}</p>{/if}
			</form>
		{/if}
		{#if form?.birthdayAdded}<p class="meta" role="status">Added your birthday to {form.birthdayAdded}.</p>{/if}
	</Sheet>

	<Sheet margin={false} padding="24px">
		<h2 class="hand h2" id="emails">Emails</h2>
		<p class="copy">
			Sign-in codes, invites and Secret Santa draws always come through. These reminders are up to you.
		</p>
		<form method="POST" action="?/emails" use:enhance={() => async ({ update }) => update({ reset: false })}>
			<ul class="prefs">
				{#each data.emails as e (e.kind)}
					<li>
						<label>
							<input type="checkbox" name={e.kind} checked={e.on} />
							<span>{e.label}</span>
						</label>
					</li>
				{/each}
			</ul>
			<div class="row-actions">
				<button class="btn btn-outline">Save emails</button>
				{#if form?.emailsSaved}<span class="meta" role="status">Saved.</span>{/if}
			</div>
		</form>
	</Sheet>

	{#if data.pushKey}
		<Sheet margin={false} padding="24px">
			<h2 class="hand h2" id="notifications">Notifications</h2>
			<p class="copy">
				Get a notification on this phone or computer when someone shares a list with you, adds things to a list you can see,
				or there's Secret Santa news. They never say what's in a note or who you're buying for. Turn them on for each device
				you use.
			</p>
			<PushToggle key={data.pushKey} />
		</Sheet>
	{/if}

	<Sheet margin={false} padding="24px">
		<h2 class="hand h2">Passkeys</h2>
		<p class="copy">Log in with your fingerprint, face or device PIN instead of waiting for a code.</p>
		<ul class="keys">
			{#each passkeys as k (k.id)}
				<li>
					<span><Icon name="key" />{k.name || 'Passkey'}</span>
					<button class="btn btn-text" onclick={() => remove(k.id)}>Remove</button>
				</li>
			{/each}
		</ul>
		<button class="btn btn-outline" onclick={add}><Icon name="key" />Add a passkey</button>
		{#if note}<p class="meta" role="status">{note}</p>{/if}
	</Sheet>

	<Sheet margin={false} padding="24px">
		<h2 class="hand h2" id="data">Your data</h2>
		<p class="copy">Everything Wrappy holds about you: your lists, items, notes, groups and Secret Santas, as a file.</p>
		<a href="/account/export" class="btn btn-outline" download>Download my data</a>

		<h3 class="danger-title">Delete my account</h3>
		<p class="copy">
			This deletes your account and everything in it for good: {plural(data.summary.lists, 'list')}, {plural(data.summary.items, 'item')} and
			their pictures, presents you've noted, your groups and Secret Santas. Groups and Secret Santas you run pass to someone else in them.
		</p>
		<form method="POST" action="?/deleteAccount" class="delete" use:enhance={askFirst<void>("Delete your account? This can't be undone.", { yes: 'Delete my account' })}>
			{#if data.summary.presents}
				<fieldset>
					<legend>
						You're getting {plural(data.summary.presents, 'present')} for other people. What should happen to {data.summary.presents === 1 ? 'it' : 'them'}?
					</legend>
					<label class="choice">
						<input type="radio" name="presents" value="keep" required />
						<span>
							<strong>Keep {data.summary.presents === 1 ? 'it' : 'them'}</strong>
							They stay reserved, shown as from “Deleted account”, so nobody buys the same thing. Anything you've bought still shows
							as a present once it's opened.
						</span>
					</label>
					<label class="choice">
						<input type="radio" name="presents" value="release" required />
						<span>
							<strong>Give {data.summary.presents === 1 ? 'it' : 'them'} up</strong>
							{data.summary.presents === 1 ? 'It goes' : 'They go'} back on the lists for someone else to get.
						</span>
					</label>
				</fieldset>
			{/if}
			{#if form?.deleteError}<p class="field-error" role="alert">{form.deleteError}</p>{/if}
			{#if form?.confirmError}<p class="field-error" role="alert">{form.confirmError}</p>{/if}
			<button class="btn btn-quiet danger-btn" disabled={!app.ready}>Delete my account</button>
		</form>
	</Sheet>
</main>

<style>
	.check-row {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		font-size: 15px;
		cursor: pointer;
	}
	.check-row input {
		width: 18px;
		height: 18px;
		accent-color: var(--gold);
		flex: none;
	}
	.page {
		padding-top: 40px;
		padding-bottom: 80px;
		display: flex;
		flex-direction: column;
		gap: 28px;
		max-width: 720px;
	}
	h1 {
		margin: 0;
		font-size: 60px;
	}
	.h2 {
		margin: 0 0 8px;
		font-size: 32px;
	}
	.stack {
		display: flex;
		flex-direction: column;
		gap: 22px;
	}
	.handle-row {
		display: flex;
		align-items: flex-end;
		gap: 4px;
	}
	.at {
		font-size: 22px;
		color: var(--muted);
		padding-bottom: 8px;
	}
	.email {
		margin: 4px 0 0;
		font-size: 22px;
	}
	.meta {
		margin: 4px 0 0;
	}
	.row-actions {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.copy {
		margin: 0 0 12px;
		font-size: 14px;
		line-height: 1.5;
		color: var(--ink2);
	}
	.prefs {
		list-style: none;
		margin: 0 0 14px;
		padding: 0;
	}
	.prefs li {
		border-bottom: 1px solid var(--rule);
	}
	.prefs label {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		font-size: 15px;
		cursor: pointer;
	}
	.prefs input {
		width: 18px;
		height: 18px;
		accent-color: var(--gold);
		flex: none;
	}
	.keys {
		list-style: none;
		margin: 0 0 14px;
		padding: 0;
	}
	.keys li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		border-bottom: 1px solid var(--rule);
		min-height: 44px;
	}
	.keys span {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 15px;
	}
	.area {
		resize: vertical;
		min-height: 48px;
	}
	.birthday {
		border: 0;
		padding: 0;
		margin: 0;
	}
	.birthday-row {
		display: flex;
		gap: 16px;
	}
	.birthday-row select {
		flex: 0 1 160px;
	}
	.opt {
		font-weight: 400;
		color: var(--muted);
	}
	.birthday-list {
		margin-top: 22px;
		padding-top: 18px;
		border-top: 1px solid var(--rule);
	}
	.danger-title {
		margin: 28px 0 6px;
		padding-top: 22px;
		border-top: 1px solid var(--rule);
		font-size: 17px;
		font-weight: 600;
	}
	.delete {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 14px;
	}
	fieldset {
		margin: 0;
		padding: 0;
		border: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	legend {
		padding: 0;
		margin-bottom: 4px;
		font-size: 15px;
		font-weight: 600;
	}
	.choice {
		display: flex;
		align-items: flex-start;
		gap: 12px;
		padding: 12px 14px;
		border: 1px solid var(--line);
		border-radius: 8px;
		font-size: 14px;
		line-height: 1.45;
		color: var(--ink2);
		cursor: pointer;
	}
	.choice:has(input:checked) {
		border-color: var(--gold);
		background: var(--gold-soft);
	}
	.choice input {
		margin-top: 3px;
		width: 18px;
		height: 18px;
		accent-color: var(--gold);
		flex: none;
	}
	.choice strong {
		display: block;
		color: var(--ink);
	}
	.danger-btn {
		color: var(--danger);
		border-color: color-mix(in srgb, var(--danger) 40%, var(--line));
	}
	@media (max-width: 520px) {
		.page :global(.sheet) {
			padding: 32px 18px 24px 46px !important;
		}
		.page :global(.sheet > .margin) {
			left: 28px !important;
		}
	}
</style>
