<script lang="ts">
	import Logo from '#lib/components/ui/Logo.svelte';
	import Sheet from '#lib/components/ui/Sheet.svelte';
</script>

<svelte:head><title>Account deleted — Wrappy</title></svelte:head>

<header class="container top"><Logo href="/" /></header>
<main class="container page">
	<h1 class="hand">Account deleted</h1>
	<Sheet tape margin={50} padding="28px 32px 28px 72px" class="sheet">
		<p class="write big" role="status">Your account and everything in it has been deleted.</p>
		<p class="copy">Thanks for using Wrappy. If you ever want to come back, you can make a new account with the same email.</p>
		<a href="/" class="btn btn-dark btn-md">Back to the home page</a>
	</Sheet>
</main>

<style>
	.top {
		padding-top: 24px;
	}
	.page {
		padding-top: 32px;
		padding-bottom: 80px;
		display: flex;
		flex-direction: column;
		gap: 24px;
		max-width: 640px;
	}
	h1 {
		margin: 0;
		font-size: 56px;
	}
	.big {
		margin: 0 0 6px;
		font-size: 24px;
	}
	.copy {
		margin: 0 0 18px;
		font-size: 15px;
		line-height: 1.5;
		color: var(--ink2);
	}
	@media (max-width: 520px) {
		h1 {
			font-size: 44px;
		}
		.page :global(.sheet) {
			padding: 24px 18px 24px 46px !important;
		}
		.page :global(.sheet > .margin) {
			left: 28px !important;
		}
	}
</style>
