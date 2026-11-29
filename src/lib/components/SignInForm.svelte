<script lang="ts">
	import { untrack } from 'svelte';
	import { authClient } from '#lib/auth-client';
	import Icon from '#lib/components/ui/Icon.svelte';

	/**
	 * Email code (and passkey) sign-in, used by the sign-in page and the list page's sign-in dialog.
	 * The parent shows its own headings; `step` says which part we're on.
	 */
	interface Props {
		/** Prefilled email, e.g. from a list invite. */
		email?: string;
		step?: 'email' | 'code';
		/** Keeps ids unique when more than one form could be on a page. */
		idPrefix?: string;
		/** Signed in. `name` is empty for a brand-new account. */
		onSignedIn: (user: { name?: string | null }) => void | Promise<void>;
	}
	let { email: initialEmail = '', step = $bindable('email'), idPrefix = 'signin', onSignedIn }: Props = $props();

	let email = $state(untrack(() => initialEmail));
	let code = $state('');
	let busy = $state(false);
	let error = $state('');
	let codeInput = $state<HTMLInputElement>();

	async function sendCode(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		busy = true;
		const res = await authClient.emailOtp.sendVerificationOtp({ email: email.trim(), type: 'sign-in' });
		busy = false;
		if (res.error) {
			error = res.error.message ?? "We couldn't send a code to that address. Check it and try again.";
			return;
		}
		step = 'code';
		queueMicrotask(() => codeInput?.focus());
	}

	async function verify(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		if (code.length !== 6) {
			error = 'Enter the 6-digit code from the email.';
			return;
		}
		busy = true;
		const res = await authClient.signIn.emailOtp({ email: email.trim(), otp: code });
		if (res.error) {
			busy = false;
			error = 'That code is wrong or has expired. Check the latest email, or send a new code.';
			return;
		}
		await onSignedIn({ name: res.data?.user?.name });
		busy = false;
	}

	async function passkey() {
		error = '';
		busy = true;
		const res = await authClient.signIn.passkey();
		if (res?.error) {
			busy = false;
			error = "Passkey sign-in didn't complete. Try again, or use an email code.";
			return;
		}
		const session = await authClient.getSession();
		await onSignedIn({ name: session.data?.user?.name });
		busy = false;
	}
</script>

{#if step === 'email'}
	<form onsubmit={sendCode} class="stack">
		<div class="field">
			<label for="{idPrefix}-email">Email</label>
			<input
				id="{idPrefix}-email"
				class="line-input"
				type="email"
				autocomplete="email webauthn"
				placeholder="you@example.com"
				required
				bind:value={email}
			/>
		</div>
		{#if error}<p class="field-error" role="alert">{error}</p>{/if}
		<button class="btn btn-primary btn-block submit" disabled={busy}>Email me a code</button>
	</form>

	<div class="or"><span></span>or<span></span></div>

	<button type="button" class="btn btn-outline btn-block alt" onclick={passkey} disabled={busy}>
		<Icon name="key" />Log in with a passkey
	</button>
{:else}
	<p class="sent">We sent a 6-digit code to <strong>{email}</strong>. It expires in 10 minutes.</p>
	<form onsubmit={verify} class="stack">
		<div class="field">
			<label for="{idPrefix}-code">Code</label>
			<input
				id="{idPrefix}-code"
				class="line-input code"
				inputmode="numeric"
				autocomplete="one-time-code"
				placeholder="123456"
				required
				bind:this={codeInput}
				bind:value={() => code, (v) => (code = v.replace(/\D/g, '').slice(0, 6))}
			/>
		</div>
		{#if error}<p class="field-error" role="alert">{error}</p>{/if}
		<button class="btn btn-primary btn-block submit" disabled={busy}>Log in</button>
	</form>

	<div class="links">
		<button type="button" class="btn btn-text" onclick={() => ((step = 'email'), (code = ''), (error = ''))}
			>Use a different email</button
		>
	</div>
{/if}

<style>
	.stack {
		display: flex;
		flex-direction: column;
		gap: 22px;
	}
	.sent {
		margin: 0 0 22px;
		font-size: 15px;
		line-height: 1.5;
		color: var(--ink2);
	}
	.submit {
		height: 52px;
		font-size: 16px;
	}
	.code {
		letter-spacing: 0.3em;
		font-size: 28px;
	}
	.or {
		display: flex;
		align-items: center;
		gap: 14px;
		margin: 26px 0;
		color: var(--muted);
		font-size: 13px;
	}
	.or span {
		flex: 1;
		height: 1px;
		background: var(--line);
	}
	.alt {
		height: 48px;
		font-size: 15px;
	}
	.links {
		margin-top: 18px;
		display: flex;
		justify-content: center;
	}
</style>
