<script lang="ts">
	import { page } from '$app/state';
	import Logo from '#lib/components/ui/Logo.svelte';
	import Icon from '#lib/components/ui/Icon.svelte';
	import AccountMenu from '#lib/components/AccountMenu.svelte';

	interface Props {
		user: { name: string; email: string; theme: string; username?: string | null } | null;
		/** What's new since they last looked. */
		activity?: number;
	}
	let { user, activity = 0 }: Props = $props();
	// Looking at the page is seeing it: no badge there, even before the count refreshes.
	const unread = $derived(page.url.pathname === '/activity' ? 0 : activity);

	const nav = [
		{ href: '/lists', label: 'My lists', match: ['/lists', '/items'] },
		{ href: '/giving', label: 'Giving', match: ['/giving'] },
		{ href: '/santa', label: 'Secret Santa', match: ['/santa'] },
		{ href: '/friends', label: 'Friends', match: ['/friends', '/u/', '/groups'] }
	];
	// A page can say which section it belongs to (page data `nav`), e.g. adding an item from a Secret Santa.
	const current = (n: (typeof nav)[number]) =>
		page.data.nav ? page.data.nav === n.href : n.match.some((m) => page.url.pathname.startsWith(m));
</script>

<header>
	<div class="container bar">
		{#if user}
			<div class="left">
				<Logo href="/lists" size="sm" />
				<nav aria-label="Main">
					{#each nav as n (n.href)}
						<a href={n.href} aria-current={current(n) ? 'page' : undefined}>{n.label}</a>
					{/each}
				</nav>
			</div>
			<div class="right">
				<a
					href="/activity"
					class="bell"
					aria-current={page.url.pathname === '/activity' ? 'page' : undefined}
					aria-label={unread ? `What's new (${unread} new)` : "What's new"}
				>
					<Icon name="bell" size={20} />
					{#if unread}<span class="count" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>{/if}
				</a>
				<a href="/lists/new" class="btn btn-primary btn-md new"><Icon name="plus" strokeWidth={2.2} /><span class="new-text">New list</span></a>
				<AccountMenu {user} />
			</div>
		{:else}
			<Logo href="/" size="sm" />
			<div class="right">
				<a href="/signin?next={encodeURIComponent(page.url.pathname)}" class="btn btn-dark btn-md">Log in</a>
			</div>
		{/if}
	</div>
</header>

<style>
	header {
		background: var(--paper);
		border-bottom: 1px solid var(--line);
		/* view-transition-name makes the header its own stacking context, so the
		   account menu's z-index only counts inside it; lift the whole header
		   above transformed (tilted) cards further down the page. */
		position: relative;
		z-index: 30;
		/* Own view-transition layer, so it stays still while the page below cross-fades. */
		view-transition-name: site-header;
	}
	.bar {
		padding-top: 14px;
		padding-bottom: 14px;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 12px 24px;
	}
	.left {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px 36px;
	}
	nav {
		display: flex;
		gap: 4px;
		font-size: 15px;
	}
	nav a {
		padding: 10px 14px;
		border-radius: 999px;
		text-decoration: none;
		color: var(--ink2);
		transition:
			background-color 0.2s,
			color 0.2s;
	}
	nav a:hover {
		color: var(--ink);
		background: color-mix(in srgb, var(--desk) 60%, transparent);
	}
	nav a[aria-current='page'] {
		background: var(--desk);
		font-weight: 600;
		color: var(--ink);
	}
	.right {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.new {
		padding: 0 18px;
		gap: 6px;
	}
	.bell {
		position: relative;
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border-radius: 50%;
		color: var(--ink2);
		transition:
			background-color 0.2s,
			color 0.2s;
	}
	.bell:hover,
	.bell[aria-current='page'] {
		color: var(--ink);
		background: var(--desk);
	}
	.count {
		position: absolute;
		top: 4px;
		right: 2px;
		min-width: 18px;
		height: 18px;
		padding: 0 5px;
		border-radius: 999px;
		background: var(--gold);
		color: var(--on-gold);
		font-size: 11px;
		font-weight: 700;
		line-height: 18px;
		text-align: center;
	}
	/* Phones: logo + actions on the first row, nav on its own row below. */
	@media (max-width: 640px) {
		.left {
			display: contents;
		}
		nav {
			order: 3;
			width: 100%;
		}
		nav {
			justify-content: space-between;
		}
		nav a {
			padding: 10px 10px;
			white-space: nowrap;
		}
		.new {
			padding: 0 14px;
		}
		.right {
			gap: 6px;
		}
	}
	/* Small phones: the plus alone, so the bell fits beside it. */
	@media (max-width: 400px) {
		.new {
			width: 44px;
			padding: 0;
			justify-content: center;
		}
		.new-text {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
		nav {
			font-size: 14px;
			gap: 0;
		}
		nav a {
			padding: 10px 7px;
		}
	}
</style>
