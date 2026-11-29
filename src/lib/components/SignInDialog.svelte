<script lang="ts" module>
	/** A reservation a signed-out guest asked for, to finish once they've signed in. */
	export interface PendingClaim {
		/** The form action's full URL, e.g. `…/lists/abc?/claim`. */
		action: string;
		fields: FormData;
		title: string;
		/** What they were doing, for the heading: "Reserve Teapot" / "Chip in towards Bike". */
		kind: 'claim' | 'chipIn';
	}
</script>

<script lang="ts">
	import { applyAction, deserialize } from '$app/forms';
	import { goto, invalidateAll } from '$app/navigation';
	import SignInForm from '#lib/components/SignInForm.svelte';

	/**
	 * Sign in without leaving the list: email code (or passkey), a name for new accounts, then the
	 * reservation they pressed goes through. Without JavaScript the buttons still post to the
	 * list's actions, which send signed-out guests to /signin and back.
	 */
	interface Props {
		/** Signed in already but with no name yet: start at the name step. */
		signedIn: boolean;
		ownerFirstName: string;
	}
	let { signedIn, ownerFirstName }: Props = $props();

	let dialog = $state<HTMLDialogElement>();
	let pending = $state<PendingClaim | null>(null);
	let step = $state<'email' | 'code' | 'name' | 'saving'>('email');
	let signInStep = $state<'email' | 'code'>('email');
	let error = $state('');
	let busy = $state(false);
	/** Bumped on each open, so the form inside starts fresh. */
	let session = $state(0);

	/** Open the dialog, optionally to finish a reservation afterwards. */
	export function open(claim: PendingClaim | null = null) {
		pending = claim;
		error = '';
		busy = false;
		signInStep = 'email';
		step = signedIn ? 'name' : 'email';
		session++;
		dialog?.showModal();
	}

	async function close() {
		dialog?.close();
		// They may have signed in before closing: show the page as it is for them now.
		if (step !== 'email') await invalidateAll();
	}

	const heading = $derived(
		step === 'name'
			? 'Nice to meet you'
			: step === 'saving'
				? 'Just a moment'
				: signInStep === 'code'
					? 'Check your email'
					: pending
						? pending.kind === 'chipIn'
							? `Chip in towards ${pending.title}`
							: `Reserve ${pending.title}`
						: 'Log in to reserve gifts'
	);

	async function signedInAs(user: { name?: string | null }) {
		if (!user.name) {
			step = 'name';
			return;
		}
		await finish();
	}

	/** New accounts need a name before reserving: other guests see who's getting what. */
	async function saveName(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		busy = true;
		const fd = new FormData(e.currentTarget as HTMLFormElement);
		const result = deserialize(
			await (await fetch('/welcome', { method: 'POST', body: fd, headers: { 'x-sveltekit-action': 'true' } })).text()
		);
		busy = false;
		if (result.type === 'failure') {
			error = String((result.data as { error?: string })?.error ?? 'Add the name your friends know you by.');
			return;
		}
		if (result.type !== 'success') {
			error = 'That didn’t save. Try again.';
			return;
		}
		await finish();
	}

	async function finish() {
		if (!pending) {
			await invalidateAll();
			dialog?.close();
			return;
		}
		step = 'saving';
		const result = deserialize(
			await (await fetch(pending.action, { method: 'POST', body: pending.fields, headers: { 'x-sveltekit-action': 'true' } })).text()
		);
		await invalidateAll();
		if (result.type === 'redirect') {
			dialog?.close();
			await goto(result.location);
		} else if (result.type === 'error') {
			// e.g. it turned out to be their own list. The page behind now shows it as it is for them.
			error = result.error?.message ?? 'That didn’t work. Try again from the list.';
		} else {
			dialog?.close();
			// A failure (someone got there first) shows on the item's row, like any other.
			if (result.type === 'failure') await applyAction(result);
		}
	}
</script>

<dialog
	bind:this={dialog}
	class="signin-dialog"
	aria-labelledby="signin-dialog-title"
	oncancel={(e) => {
		e.preventDefault();
		if (step !== 'saving') close();
	}}
	onclick={(e) => {
		if (e.target === dialog && step !== 'saving') close();
	}}
>
	<div class="box">
		<button type="button" class="btn btn-icon close" aria-label="Close" onclick={close} disabled={step === 'saving'}>×</button>
		<h2 id="signin-dialog-title" class="hand">{heading}</h2>

		{#if step === 'email' || step === 'code'}
			{#if signInStep === 'email'}
				<p class="sub">
					Log in or create an account with your email. We'll send you a code, no password needed. {ownerFirstName} won't see
					what you reserve.
				</p>
			{/if}
			{#key session}
				<SignInForm idPrefix="dialog" bind:step={signInStep} onSignedIn={signedInAs} />
			{/key}
		{:else if step === 'name'}
			<p class="sub">What should friends call you? Other guests see who's getting what, so nobody buys the same thing.</p>
			<form class="stack" onsubmit={saveName}>
				<div class="field">
					<label for="dialog-name">Your name</label>
					<!-- svelte-ignore a11y_autofocus -->
					<input id="dialog-name" name="name" class="line-input" autocomplete="name" required maxlength="60" autofocus />
				</div>
				{#if error}<p class="field-error" role="alert">{error}</p>{/if}
				<button class="btn btn-primary btn-block submit" disabled={busy}>{pending ? 'Continue' : 'Save'}</button>
			</form>
		{:else}
			{#if error}
				<p class="field-error" role="alert">{error}</p>
				<button type="button" class="btn btn-dark" onclick={close}>Close</button>
			{:else}
				<p class="sub" role="status">Reserving {pending?.title}…</p>
			{/if}
		{/if}
	</div>
</dialog>

<style>
	.signin-dialog {
		padding: 0;
		border: none;
		border-radius: 8px;
		background: var(--paper);
		color: var(--ink);
		box-shadow: var(--shadow);
		width: min(440px, calc(100vw - 32px));
		max-width: none;
		max-height: calc(100dvh - 32px);
	}
	.signin-dialog::backdrop {
		background: rgba(0, 0, 0, 0.45);
	}
	.box {
		position: relative;
		padding: 28px 28px 26px;
	}
	.close {
		position: absolute;
		top: 10px;
		right: 10px;
		font-size: 26px;
		line-height: 1;
	}
	h2 {
		margin: 0 36px 8px 0;
		font-size: 40px;
		line-height: 1.05;
		overflow-wrap: anywhere;
	}
	.sub {
		margin: 0 0 22px;
		font-size: 15px;
		line-height: 1.5;
		color: var(--ink2);
	}
	.stack {
		display: flex;
		flex-direction: column;
		gap: 22px;
	}
	.submit {
		height: 52px;
		font-size: 16px;
	}
	.field-error {
		margin: 0 0 16px;
	}
</style>
