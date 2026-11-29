<script lang="ts">
	import { onMount } from 'svelte';
	import { invalidate } from '$app/navigation';
	import Sheet from '#lib/components/ui/Sheet.svelte';
	import Icon, { type IconName } from '#lib/components/ui/Icon.svelte';
	import { plural, timeAgo } from '#lib/format';
	import type { Activity } from '#lib/server/activity';

	let { data } = $props();

	// This visit marked everything as seen: refresh the header's count.
	onMount(() => {
		invalidate('app:activity');
	});

	const fresh = $derived(data.entries.filter((e) => e.isNew));
	const earlier = $derived(data.entries.filter((e) => !e.isNew));

	const icons: Record<Activity['kind'], IconName> = {
		shared: 'list',
		items: 'plus',
		opened: 'users',
		drawn: 'shuffle',
		message: 'mail'
	};
	const href = (e: Activity) => ('listId' in e ? `/lists/${e.listId}` : `/santa/${e.santaId}`);

	/** "Kite, Scarf and 2 more". */
	function some(titles: string[], count: number) {
		const extra = count - titles.length;
		if (!extra) return titles.length > 1 ? `${titles.slice(0, -1).join(', ')} and ${titles.at(-1)}` : titles[0];
		return `${titles.join(', ')} and ${extra} more`;
	}
	function names(list: string[], count: number) {
		const extra = count - list.length;
		if (!extra) return list.length > 1 ? `${list[0]} and ${list[1]}` : list[0];
		return `${list.join(', ')} and ${plural(extra, 'other')}`;
	}
</script>

<svelte:head><title>What's new — Wrappy</title></svelte:head>

{#snippet entry(e: (typeof data.entries)[number])}
	<li class:new={e.isNew}>
		<span class="icon" aria-hidden="true"><Icon name={icons[e.kind]} size={18} /></span>
		<div class="body">
			<p class="line">
				{#if e.kind === 'shared'}
					<strong>{e.ownerName}</strong> shared <a href={href(e)}>{e.listTitle}</a> with you{e.groupName ? ` and ${e.groupName}` : ''}.
				{:else if e.kind === 'items'}
					<strong>{e.ownerName}</strong> added {some(e.titles, e.count)} to <a href={href(e)}>{e.listTitle}</a>.
				{:else if e.kind === 'opened'}
					<strong>{names(e.names, e.count)}</strong> opened your list <a href={href(e)}>{e.listTitle}</a>.
				{:else if e.kind === 'drawn'}
					Names have been drawn for <a href={href(e)}>{e.santaName}</a>. See who you're buying for.
				{:else if e.kind === 'message'}
					{#if e.from}
						<strong>{e.from}</strong> sent you {e.count > 1 ? plural(e.count, 'message') : 'a message'} in
					{:else}
						Your Secret Santa sent you {e.count > 1 ? plural(e.count, 'message') : 'a message'} in
					{/if}
					<a href={href(e)}>{e.santaName}</a>.
				{/if}
			</p>
			{#if e.kind === 'message'}<p class="preview write">“{e.preview}”</p>{/if}
			<p class="meta">
				<time datetime={e.at.toISOString()}>{timeAgo(e.at, data.now)}</time>{#if e.isNew}<span class="tag">new</span>{/if}
			</p>
		</div>
	</li>
{/snippet}

<main class="container page">
	<div>
		<h1 class="hand">What's new</h1>
		<p class="sub">
			Lists shared with you, new items on lists you can see, and your Secret Santa news from the last 30 days. Nothing about who's
			getting what.
		</p>
	</div>

	{#if data.entries.length}
		<Sheet tape margin={50} padding="20px 28px 22px 72px" class="sheet">
			{#if fresh.length}
				<h2 class="label">New since you last looked</h2>
				<ul>
					{#each fresh as e, i (i)}{@render entry(e)}{/each}
				</ul>
			{/if}
			{#if earlier.length}
				{#if fresh.length}<h2 class="label earlier">Earlier</h2>{/if}
				<ul>
					{#each earlier as e, i (i)}{@render entry(e)}{/each}
				</ul>
			{/if}
		</Sheet>
	{:else}
		<Sheet margin={50} padding="28px 28px 28px 72px" class="sheet">
			<p class="write empty">Nothing new yet.</p>
			<p class="meta">
				When someone shares a list with you or adds to one you can see, opens one of your lists, or your Secret Santa sends a note,
				it'll show up here.
			</p>
		</Sheet>
	{/if}
</main>

<style>
	.page {
		padding-top: 48px;
		padding-bottom: 80px;
		display: flex;
		flex-direction: column;
		gap: 28px;
		max-width: 760px;
	}
	h1 {
		margin: 0;
		font-size: 60px;
	}
	.sub {
		margin: 8px 0 0;
		font-size: 16px;
		line-height: 1.5;
		color: var(--ink2);
		max-width: 620px;
	}
	.label {
		margin: 0 0 4px;
		font-size: 13px;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--ink2);
	}
	.earlier {
		margin-top: 24px;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	li {
		display: flex;
		gap: 14px;
		padding: 14px 0;
		border-bottom: 1px solid var(--rule);
	}
	li:last-child {
		border-bottom: 0;
	}
	.icon {
		flex: none;
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border-radius: 50%;
		background: var(--desk);
		color: var(--ink2);
	}
	li.new .icon {
		background: var(--gold-soft);
		color: var(--gold-text);
	}
	.body {
		flex: 1;
		min-width: 0;
	}
	.line {
		margin: 0;
		font-size: 16px;
		line-height: 1.45;
		overflow-wrap: anywhere;
	}
	.line a {
		color: var(--ink);
	}
	.preview {
		margin: 6px 0 0;
		font-size: 18px;
		color: var(--ink2);
		overflow-wrap: anywhere;
	}
	.meta {
		margin: 4px 0 0;
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.tag {
		font-size: 12px;
		font-weight: 600;
		padding: 1px 8px;
		border-radius: 999px;
		background: var(--gold-soft);
		color: var(--gold-text);
	}
	.empty {
		margin: 0 0 6px;
		font-size: 24px;
	}
	@media (max-width: 520px) {
		h1 {
			font-size: 48px;
		}
		.page :global(.sheet) {
			padding: 18px 16px 18px 40px !important;
		}
		.page :global(.sheet > .margin) {
			left: 24px !important;
		}
	}
</style>
