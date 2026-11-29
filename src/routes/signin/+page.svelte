<script lang="ts">
	import { goto } from '$app/navigation';
	import Logo from '#lib/components/ui/Logo.svelte';
	import Sheet from '#lib/components/ui/Sheet.svelte';
	import SignInForm from '#lib/components/SignInForm.svelte';

	let { data } = $props();
	let step = $state<'email' | 'code'>('email');

	async function finish(user: { name?: string | null }) {
		// Work out where to go first: refreshing this page's data now would redirect (we're signed
		// in) and swap `data` for the destination's, which has no `next`.
		const next = data.next;
		await goto(user.name ? next : `/welcome?next=${encodeURIComponent(next)}`, { invalidateAll: true });
	}
</script>

<svelte:head><title>Log in — Wrappy</title></svelte:head>

<div class="page">
	<header class="container top">
		<Logo />
	</header>

	<main>
		<Sheet tape margin={40} padding="44px 40px 36px 64px" class="login">
			{#if step === 'email'}
				<h1 class="hand">Welcome</h1>
				<p class="sub">Log in or create an account — we'll email you a code, no password needed.</p>
			{:else}
				<h1 class="hand">Check your email</h1>
			{/if}
			<!-- Filled in when arriving from a list invite email. -->
			<SignInForm email={data.email ?? ''} bind:step onSignedIn={finish} />
		</Sheet>
	</main>
</div>

<style>
	.page {
		min-height: 100vh;
		display: flex;
		flex-direction: column;
	}
	.top {
		width: 100%;
		max-width: 1200px;
		padding-top: 24px;
		padding-bottom: 24px;
	}
	main {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 32px 20px 80px;
	}
	main :global(.login) {
		width: 100%;
		max-width: 460px;
	}
	h1 {
		margin: 0 0 8px;
		font-size: 52px;
	}
	.sub {
		margin: 0 0 28px;
		font-size: 15px;
		line-height: 1.5;
		color: var(--ink2);
	}
	@media (max-width: 480px) {
		main :global(.login) {
			padding: 40px 22px 32px 46px !important;
		}
		main :global(.login .margin) {
			left: 26px !important;
		}
	}
</style>
