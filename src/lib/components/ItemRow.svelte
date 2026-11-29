<script lang="ts">
	import { enhance } from '$app/forms';
	import Icon from '#lib/components/ui/Icon.svelte';
	import { formatPrice, plural } from '#lib/format';
	import type { ListItemView } from '#lib/server/lists';
	import { writeIn, reducedMotion } from '#lib/motion';
	import { announce, actionName } from '#lib/announce.svelte';
	import type { PendingClaim } from '#lib/components/SignInDialog.svelte';

	interface Props {
		item: ListItemView;
		listId: string;
		/** owner = editing own list; guest = someone else viewing it. */
		mode: 'owner' | 'guest';
		signedIn: boolean;
		ownerName: string;
		claimError?: string | null;
		/** Drag-and-drop handle (owner mode only). */
		dragHandle?: import('svelte').Snippet;
		/** Guests: the list's occasions still to be opened, to say which one a present is for. */
		occasions?: { id: string; name: string }[];
		/** Which occasion to suggest (the next one coming up). */
		defaultOccasion?: string | null;
		/** Names for occasion ids mentioned on claims. */
		occasionNames?: Record<string, string>;
		/**
		 * Signed-out guests: open the sign-in dialog, which finishes this reservation afterwards.
		 * Without it (or without JavaScript) the buttons go to the sign-in page instead.
		 */
		onSignIn?: (claim: PendingClaim) => void;
	}
	let {
		item,
		listId,
		mode,
		signedIn,
		ownerName,
		claimError = null,
		dragHandle,
		occasions = [],
		defaultOccasion = null,
		occasionNames = {},
		onSignIn
	}: Props = $props();
	/** Show the real claim forms: signed in, or the sign-in dialog will take over. */
	const canClaim = $derived(signedIn || !!onSignIn);
	/** Only ask when there's a choice; with one left the server picks it. */
	const askOccasion = $derived(occasions.length > 1);
	const forName = (id: string | null | undefined) => (id && occasionNames[id] ? `for ${occasionNames[id]}` : '');

	const claims = $derived(item.claims);
	const mine = $derived(claims.mine);
	const others = $derived(claims.others);
	/** Your present can move between occasions until the one it's for has been opened. */
	const canMoveMine = $derived(
		askOccasion &&
			!!mine &&
			(!mine.occasionId || occasions.some((o) => o.id === mine.occasionId) || !occasionNames[mine.occasionId])
	);
	const group = $derived(claims.group);
	const single = $derived(claims.quantity === 1 && !group);
	const money = (v: string | null | undefined) => formatPrice(v ?? '0', item.currency) ?? '';
	/** Group gift progress for guests: "£30 of £80 chipped in". */
	const progress = $derived(group && group.pledged !== null ? `${money(group.pledged)} of ${money(group.target)} chipped in` : '');
	const left = $derived(group?.pledged != null ? Math.max(0, Number(group.target) - Number(group.pledged)) : 0);
	const chippers = $derived(
		group && mode === 'guest'
			? others.map((c) => `${c.byName ?? 'someone'} ${money(c.amount)}`).join(' · ')
			: ''
	);
	let amount = $state('');
	const struck = $derived(!mine && (claims.full || (mode === 'owner' && single && others.length > 0)));
	const price = $derived(formatPrice(item.price, item.currency));
	const wanted = $derived(
		group ? 'group gift' : claims.quantity === null ? 'more than one is fine' : claims.quantity > 1 ? `wants ${claims.quantity}` : null
	);
	const meta = $derived([item.notes, item.link?.host, price, wanted].filter(Boolean) as string[]);
	const detailHref = $derived(mode === 'owner' ? `/items/${item.id}?list=${listId}` : `/lists/${listId}/items/${item.id}`);
	const takenNote = $derived.by(() => {
		if (group) {
			if (mode === 'owner') return others.length ? `from ${others.map((c) => c.byName).join(', ')}` : '';
			return claims.full ? 'all chipped in' : progress;
		}
		if (!others.length) return '';
		if (single || mode === 'owner') {
			// One claimer, or the owner's revealed (bought) ones: say who where we can.
			const named = others.filter((c) => c.byName).map((c) => c.byName);
			const verb = others[0].status === 'bought' ? 'bought' : 'reserved';
			const occ = mode === 'guest' ? forName(others[0].occasionId) : '';
			if (single) return [named.length ? `${verb} by ${named[0]}` : verb, occ].filter(Boolean).join(' ');
			return `bought by ${named.join(', ')}`;
		}
		const taken = others.length + (mine ? 1 : 0);
		return claims.quantity === null ? `${plural(taken, 'person', 'people')} getting this` : `${taken} of ${claims.quantity} taken`;
	});
	let pending = $state(false);
	/** Bumped on a successful claim / mark-as-bought to replay the celebration burst. */
	let burst = $state(0);
	const submit = ({ action, formData, cancel }: { action: URL; formData: FormData; cancel: () => void }) => {
		if (!signedIn && onSignIn) {
			cancel();
			onSignIn({ action: action.href, fields: formData, title: item.title, kind: /\/chipIn\b/.test(action.search) ? 'chipIn' : 'claim' });
			return;
		}
		pending = true;
		return async ({ result, update }: { result: { type: string }; update: () => Promise<void> }) => {
			await update();
			pending = false;
			if (result.type === 'success' && /[?&]\/(claim|bought|chipIn)\b/.test(action.search) && !reducedMotion()) burst++;
			if (result.type === 'success') {
				amount = '';
				const said = done[actionName(action)];
				if (said) announce(said(item.title));
			}
		};
	};
	/** What to tell screen readers once each action has worked. */
	const done: Record<string, (title: string) => string> = {
		claim: (t) => `You're getting ${t}.`,
		chipIn: (t) => `You're chipping in towards ${t}.`,
		bought: (t) => `Marked ${t} as bought.`,
		unclaim: (t) => `You're not getting ${t} any more.`,
		setOccasion: (t) => `Changed which occasion ${t} is for.`
	};
	const sparks = Array.from({ length: 8 }, (_, i) => i * 45);
</script>

<div class="row" class:has-handle={!!dragHandle}>
	{#if dragHandle}{@render dragHandle()}{/if}
	{#if item.cover}
		<a href={detailHref} class="thumb" tabindex="-1" aria-hidden="true">
			<img src={item.cover} alt="" loading="lazy" />
			{#if item.imageCount > 1}<span class="more">+{item.imageCount - 1}</span>{/if}
		</a>
	{/if}
	<div class="body">
		<div class="name-line">
			{#key burst}
				{#if burst}
					<span class="burst" aria-hidden="true">
						{#each sparks as deg (deg)}<i style="--a: {deg}deg"></i>{/each}
					</span>
				{/if}
			{/key}
			<a href={detailHref} class="write name" class:struck>{item.title}</a>
			{#if item.mostWanted}<Icon name="star" label="Most wanted" />{/if}
		</div>
		{#if meta.length}<p class="meta line">{meta.join(' · ')}</p>{/if}
		{#if chippers}<p class="meta line chippers">{chippers}</p>{/if}
		{#if item.suggestion}
			<p class="suggest" class:for-me={item.suggestion.forViewer}>
				{item.suggestion.forViewer
					? `${ownerName} thinks you'd be perfect to get this`
					: `idea for ${item.suggestion.name}`}
			</p>
		{/if}
	</div>

	<div class="actions">
		{#if mode === 'owner'}
			{#if takenNote}<span class="note" in:writeIn>{takenNote}</span>{/if}
			{#if item.link}
				<a href={item.link.url} target="_blank" rel="noopener noreferrer" class="btn btn-icon" aria-label="Open in shop"
					><Icon name="link" /></a
				>
			{/if}
			<a href={detailHref} class="btn btn-icon" aria-label="Edit {item.title}"><Icon name="edit" /></a>
		{:else if group && !mine && !claims.full}
			{#if takenNote}<span class="note" in:writeIn>{takenNote}</span>{/if}
			{#if canClaim}
				<form method="POST" action="?/chipIn" class="pick" use:enhance={submit}>
					<input type="hidden" name="itemId" value={item.id} />
					<label for="chip-{item.id}" class="sr-only">How much will you chip in towards {item.title}?</label>
					<input
						id="chip-{item.id}"
						name="amount"
						class="line-input amount"
						inputmode="decimal"
						placeholder={left ? String(left) : '20'}
						bind:value={amount}
						autocomplete="off"
					/>
					{#if askOccasion}
						<label for="occ-chip-{item.id}" class="sr-only">Which occasion is it for?</label>
						<select id="occ-chip-{item.id}" name="occasionId" class="line-input occ">
							{#each occasions as o (o.id)}<option value={o.id} selected={o.id === defaultOccasion}>for {o.name}</option>{/each}
						</select>
					{/if}
					<button class="btn btn-outline" disabled={pending || !amount.trim()}>Chip in</button>
				</form>
			{:else}
				<a class="btn btn-outline" href="/signin?next={encodeURIComponent(`/lists/${listId}`)}">Chip in</a>
			{/if}
		{:else if !mine && !claims.full}
			{#if takenNote}<span class="note" in:writeIn>{takenNote}</span>{/if}
			{#if canClaim}
				<form method="POST" action="?/claim" class="pick" use:enhance={submit}>
					<input type="hidden" name="itemId" value={item.id} />
					{#if askOccasion}
						<label for="occ-{item.id}" class="sr-only">Which occasion is it for?</label>
						<select id="occ-{item.id}" name="occasionId" class="line-input occ">
							{#each occasions as o (o.id)}<option value={o.id} selected={o.id === defaultOccasion}>for {o.name}</option>{/each}
						</select>
					{/if}
					<button class="btn btn-outline" disabled={pending}>I'll get it</button>
				</form>
			{:else}
				<a class="btn btn-outline" href="/signin?next={encodeURIComponent(`/lists/${listId}`)}">I'll get it</a>
			{/if}
		{:else if mine?.status === 'buying'}
			<span class="note" in:writeIn>{group ? `you're chipping in ${money(mine.amount)}` : "you're getting this"}</span>
			{#if mine && canMoveMine}
				<form method="POST" action="?/setOccasion" use:enhance={submit}>
					<input type="hidden" name="itemId" value={item.id} />
					<label for="occ-mine-{item.id}" class="sr-only">Which occasion is it for?</label>
					<select
						id="occ-mine-{item.id}"
						name="occasionId"
						class="line-input occ"
						disabled={pending}
						onchange={(e) => (e.currentTarget as HTMLSelectElement).form?.requestSubmit()}
					>
						{#if !occasions.some((o) => o.id === mine.occasionId)}<option value="" selected disabled>which occasion?</option>{/if}
						{#each occasions as o (o.id)}<option value={o.id} selected={o.id === mine.occasionId}>for {o.name}</option>{/each}
					</select>
				</form>
			{:else if mine?.occasionId && forName(mine.occasionId)}
				<span class="note">{forName(mine.occasionId)}</span>
			{/if}
			<form method="POST" action="?/bought" use:enhance={submit}>
				<input type="hidden" name="itemId" value={item.id} />
				<button class="btn btn-primary" disabled={pending}>Mark as bought</button>
			</form>
			<form method="POST" action="?/unclaim" use:enhance={submit}>
				<input type="hidden" name="itemId" value={item.id} />
				<button class="btn btn-text" disabled={pending}>Undo</button>
			</form>
		{:else if mine}
			<span class="note" in:writeIn>{group ? `you put in ${money(mine.amount)}` : 'bought by you'}</span>
			{#if mine && canMoveMine}
				<form method="POST" action="?/setOccasion" use:enhance={submit}>
					<input type="hidden" name="itemId" value={item.id} />
					<label for="occ-mine-{item.id}" class="sr-only">Which occasion is it for?</label>
					<select
						id="occ-mine-{item.id}"
						name="occasionId"
						class="line-input occ"
						disabled={pending}
						onchange={(e) => (e.currentTarget as HTMLSelectElement).form?.requestSubmit()}
					>
						{#if !occasions.some((o) => o.id === mine.occasionId)}<option value="" selected disabled>which occasion?</option>{/if}
						{#each occasions as o (o.id)}<option value={o.id} selected={o.id === mine.occasionId}>for {o.name}</option>{/each}
					</select>
				</form>
			{:else if mine?.occasionId && forName(mine.occasionId)}
				<span class="note">{forName(mine.occasionId)}</span>
			{/if}
			<form method="POST" action="?/unclaim" use:enhance={submit}>
				<input type="hidden" name="itemId" value={item.id} />
				<button class="btn btn-text" disabled={pending}>Undo</button>
			</form>
		{:else}
			<span class="note" in:writeIn>{takenNote}</span>
		{/if}
	</div>
	{#if claimError}<p class="field-error full" role="alert">{claimError}</p>{/if}
</div>

<style>
	.occ {
		width: auto;
		min-width: 0;
		flex: 0 1 auto;
		height: 40px;
		font-family: var(--font-ui);
		font-size: 15px;
		max-width: 170px;
	}
	.amount {
		width: 72px;
		height: 40px;
		font-size: 18px;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 16px;
		padding: 16px 0;
		border-bottom: 1px solid var(--rule);
		background: var(--paper);
	}
	.thumb {
		position: relative;
		flex: none;
		width: 56px;
		height: 56px;
		border-radius: 4px;
		overflow: hidden;
		background: var(--desk);
	}
	.thumb img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	.more {
		position: absolute;
		right: 3px;
		bottom: 3px;
		padding: 1px 5px;
		border-radius: 999px;
		background: var(--paper);
		color: var(--ink);
		font-size: 11px;
		font-weight: 600;
	}
	.body {
		flex: 1 1 180px;
		min-width: 0;
	}
	@media (max-width: 520px) {
		.thumb {
			width: 48px;
			height: 48px;
		}
		.name {
			font-size: 22px;
		}
	}
	.name-line {
		position: relative;
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.name {
		margin: 0;
		font-size: 24px;
		line-height: 1.2;
		color: var(--ink);
		text-decoration: none;
		overflow-wrap: anywhere;
	}
	.name:hover {
		text-decoration: underline;
		text-decoration-color: var(--line);
		text-underline-offset: 4px;
	}
	/* Strike-through drawn as a background line so it can sweep across when an item is taken. */
	.name {
		background: linear-gradient(var(--gold), var(--gold)) no-repeat 0 58% / 0% 2px;
		-webkit-box-decoration-break: clone;
		box-decoration-break: clone;
		transition:
			background-size 0.45s cubic-bezier(0.65, 0, 0.35, 1),
			color 0.3s;
	}
	.name.struck {
		color: var(--faint);
		background-size: 100% 2px;
	}
	.name.struck:hover {
		text-decoration: none;
	}
	/* Eight gold sparks fly out from the start of the name, then fade. */
	.burst {
		position: absolute;
		inset: 50% auto auto 0;
		pointer-events: none;
	}
	.burst i {
		position: absolute;
		left: -2px;
		top: -2px;
		width: 4px;
		height: 9px;
		border-radius: 2px;
		background: var(--gold);
		opacity: 0;
		transform: rotate(var(--a)) translateY(0);
		animation: spark 0.75s cubic-bezier(0.2, 0.7, 0.3, 1) forwards;
	}
	@keyframes spark {
		0% {
			opacity: 1;
			transform: rotate(var(--a)) translateY(-8px) scaleY(1);
		}
		100% {
			opacity: 0;
			transform: rotate(var(--a)) translateY(-28px) scaleY(0.5);
		}
	}
	.line {
		margin: 4px 0 0;
		overflow: hidden;
		text-overflow: ellipsis;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
	}
	.suggest {
		margin: 4px 0 0;
		font-family: var(--font-hand);
		font-weight: 700;
		font-size: 20px;
		color: var(--gold-text);
	}
	.suggest.for-me {
		display: inline-block;
		padding: 2px 10px;
		background: var(--gold-soft);
		transform: rotate(-0.6deg);
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}
	.actions form {
		display: contents;
	}
	/* The occasion picker sits beside its button, never stacked above it. */
	.actions form.pick {
		display: flex;
		flex-wrap: nowrap;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}
	.pick .btn {
		flex: none;
	}
	.full {
		flex-basis: 100%;
	}
</style>
