<script lang="ts">
	import { app } from '#lib/ready.svelte';
	import { enhance } from '$app/forms';
	import { tick } from 'svelte';
	import Icon from '#lib/components/ui/Icon.svelte';
	import { askFirst } from '#lib/confirm.svelte';
	import { joinNames } from '#lib/format';
	import { writeIn } from '#lib/motion';
	import { announce, actionName } from '#lib/announce.svelte';
	import type { ExtraView } from '#lib/server/extras';
	import { formatPrice } from '#lib/format';

	/** One thing a guest added that isn't on the list: an idea anyone can get, or a present someone's got. */
	interface Props {
		x: ExtraView;
		/** The list's occasions still to be opened. */
		occasions: { id: string; name: string }[];
		defaultOccasion: string | null;
		occasionNames: Record<string, string>;
		/** People who can see the list that something you're getting can also be from. */
		coGivers?: { id: string; name: string }[];
		/** The list owner's first name. */
		ownerName?: string;
		error?: string | null;
	}
	let { x, occasions, defaultOccasion, occasionNames, coGivers = [], ownerName = 'They', error = null }: Props = $props();

	const claim = $derived(x.claim);
	/** Only ask when there's a choice; with one left the server picks it. */
	const askOccasion = $derived(occasions.length > 1);
	const canMove = $derived(askOccasion && !!claim?.mine && !claim.locked);
	const forName = (id: string | null | undefined) => (id && occasionNames[id] ? `for ${occasionNames[id]}` : '');
	// Something you added as already got needs no "idea from you": the note says you bought it.
	const from = $derived(x.mine && claim?.mine ? '' : x.mine ? 'idea from you' : x.byName ? `idea from ${x.byName}` : 'idea');
	const price = $derived(x.price ? formatPrice(x.price.amount, x.price.currency) : null);
	const note = $derived.by(() => {
		if (!claim) return '';
		if (claim.mine) {
			if (!claim.with.length) return claim.status === 'bought' ? 'bought by you' : "you're getting this";
			const you = `you & ${joinNames(claim.with.map((w) => w.name))}`;
			return claim.status === 'bought' ? `bought by ${you}` : `${you} are getting this`;
		}
		if (claim.withYou) {
			const you = claim.byName ? `you & ${claim.byName}` : 'you';
			return claim.status === 'bought' ? `bought by ${you}` : `${you} are getting this`;
		}
		const who = claim.byName;
		const said = claim.status === 'bought' ? (who ? `bought by ${who}` : 'bought') : who ? `${who} is getting this` : 'reserved';
		return [said, forName(claim.occasionId)].filter(Boolean).join(' ');
	});

	/** Who else it can be from: anyone who can see the list, plus anyone already on it. */
	const fromChoices = $derived.by(() => {
		if (!claim?.mine) return [];
		const ids = new Set(coGivers.map((p) => p.id));
		return [...coGivers, ...claim.with.filter((w) => !ids.has(w.id))];
	});
	let pickingFrom = $state(false);

	let editing = $state(false);
	let titleInput = $state<HTMLInputElement>();
	async function startEdit() {
		editing = true;
		await tick();
		titleInput?.select();
	}

	let pending = $state(false);
	/** What to tell screen readers once each action has worked. */
	const done: Record<string, (title: string) => string> = {
		claimExtra: (t) => `You're getting ${t}.`,
		boughtExtra: (t) => `Marked ${t} as bought.`,
		unclaimExtra: (t) => `You're not getting ${t} any more.`,
		setExtraOccasion: (t) => `Changed which occasion ${t} is for.`,
		setExtraWith: (t) => `Saved who ${t} is from.`,
		editExtra: () => 'Saved.',
		removeExtra: (t) => `Removed ${t}.`
	};
	const submit = ({ action }: { action: URL }) => {
		pending = true;
		const title = x.title;
		return async ({ result, update }: { result: { type: string }; update: (o?: { reset?: boolean }) => Promise<void> }) => {
			await update({ reset: false });
			pending = false;
			if (result.type === 'success') {
				editing = false;
				pickingFrom = false;
				announce(done[actionName(action)]?.(title) ?? 'Done.');
			}
		};
	};
	const confirmRemove = askFirst(
		() =>
			claim?.mine
				? `Remove ${x.title}? Other guests won't see that you got it any more.`
				: `Remove ${x.title}? Other guests won't see the idea any more.`,
		{ yes: 'Remove' },
		submit
	);
</script>

<div class="extra">
	{#if editing}
		<form method="POST" action="?/editExtra" class="edit" use:enhance={submit}>
			<input type="hidden" name="extraId" value={x.id} />
			<label for="extra-edit-{x.id}" class="sr-only">What it is</label>
			<input
				id="extra-edit-{x.id}"
				bind:this={titleInput}
				name="title"
				class="line-input title-input"
				maxlength="200"
				autocomplete="off"
				value={x.title}
				required
				onkeydown={(e) => e.key === 'Escape' && (editing = false)}
			/>
			<label for="extra-edit-price-{x.id}" class="sr-only">Price (only you can see it)</label>
			<input
				id="extra-edit-price-{x.id}"
				name="price"
				class="line-input price-input"
				inputmode="decimal"
				autocomplete="off"
				placeholder="Price"
				title="Only you can see this"
				value={x.price?.amount ?? ''}
			/>
			{#if x.price}<input type="hidden" name="currency" value={x.price.currency} />{/if}
			{#if canMove && claim}
				<label for="extra-edit-occ-{x.id}" class="sr-only">Which occasion is it for?</label>
				<select id="extra-edit-occ-{x.id}" name="occasionId" class="line-input occ">
					{#if !occasions.some((o) => o.id === claim.occasionId)}<option value="" selected disabled>which occasion?</option>{/if}
					{#each occasions as o (o.id)}<option value={o.id} selected={o.id === claim.occasionId}>for {o.name}</option>{/each}
				</select>
			{/if}
			<button class="btn btn-dark" disabled={pending}>Save</button>
			<button type="button" class="btn btn-text" onclick={() => (editing = false)}>Cancel</button>
		</form>
	{:else}
		<div class="body">
			<span class="write title" class:struck={!!claim && !claim.mine}>{x.title}</span>
			{#if from || price}<span class="meta">{[from, price && `${price} (only you see this)`].filter(Boolean).join(' · ')}</span>{/if}
		</div>
		<div class="actions">
			{#if !claim}
				<form method="POST" action="?/claimExtra" class="pick" use:enhance={submit}>
					<input type="hidden" name="extraId" value={x.id} />
					{#if askOccasion}
						<label for="extra-occ-{x.id}" class="sr-only">Which occasion is it for?</label>
						<select id="extra-occ-{x.id}" name="occasionId" class="line-input occ">
							{#each occasions as o (o.id)}<option value={o.id} selected={o.id === defaultOccasion}>for {o.name}</option>{/each}
						</select>
					{/if}
					<button class="btn btn-outline" disabled={pending}>I'll get it</button>
				</form>
			{:else}
				<span class="note" in:writeIn>{note}</span>
				{#if claim.mine}
					{#if canMove}
						<form method="POST" action="?/setExtraOccasion" use:enhance={submit}>
							<input type="hidden" name="extraId" value={x.id} />
							<label for="extra-mine-occ-{x.id}" class="sr-only">Which occasion is it for?</label>
							<select
								id="extra-mine-occ-{x.id}"
								name="occasionId"
								class="line-input occ"
								disabled={pending}
								onchange={(e) => (e.currentTarget as HTMLSelectElement).form?.requestSubmit()}
							>
								{#if !occasions.some((o) => o.id === claim.occasionId)}<option value="" selected disabled>which occasion?</option>{/if}
								{#each occasions as o (o.id)}<option value={o.id} selected={o.id === claim.occasionId}>for {o.name}</option>{/each}
							</select>
						</form>
					{:else if forName(claim.occasionId)}
						<span class="note">{forName(claim.occasionId)}</span>
					{/if}
					{#if claim.status === 'buying'}
						<form method="POST" action="?/boughtExtra" use:enhance={submit}>
							<input type="hidden" name="extraId" value={x.id} />
							<button class="btn btn-primary" disabled={pending}>Mark as bought</button>
						</form>
					{/if}
					{#if fromChoices.length}
						<button
							type="button"
							class="btn btn-text"
							aria-expanded={pickingFrom}
							aria-controls="extra-from-{x.id}"
							onclick={() => (pickingFrom = !pickingFrom)}>{claim.with.length ? 'Change who' : 'From someone else too?'}</button
						>
					{/if}
					{#if !claim.locked}
						<form method="POST" action="?/unclaimExtra" use:enhance={submit}>
							<input type="hidden" name="extraId" value={x.id} />
							<button class="btn btn-text" disabled={pending}>Undo</button>
						</form>
					{/if}
				{/if}
			{/if}
			{#if x.mine && x.editable}
				<button type="button" class="btn btn-icon" aria-label="Edit {x.title}" onclick={startEdit}><Icon name="edit" size={16} /></button>
				<form method="POST" action="?/removeExtra" use:enhance={confirmRemove}>
					<input type="hidden" name="extraId" value={x.id} />
					<button class="btn btn-icon" aria-label="Remove {x.title}" disabled={pending || !app.ready}><Icon name="trash" size={16} /></button>
				</form>
			{/if}
		</div>
	{/if}
	{#if pickingFrom && claim?.mine && !editing}
		<form id="extra-from-{x.id}" method="POST" action="?/setExtraWith" class="from-pick full" use:enhance={submit}>
			<input type="hidden" name="extraId" value={x.id} />
			<fieldset>
				<legend class="label">Who's it from, as well as you?</legend>
				{#each fromChoices as p (p.id)}
					<label class="who-from">
						<input type="checkbox" name="userId" value={p.id} checked={claim.with.some((w) => w.id === p.id)} />
						{p.name}
					</label>
				{/each}
			</fieldset>
			<p class="meta hint">They'll see it's from them too. {ownerName} won't see who it's from until they open it.</p>
			<button class="btn btn-dark" disabled={pending}>Save</button>
		</form>
	{/if}
	{#if error}<p class="field-error full" role="alert">{error}</p>{/if}
</div>

<style>
	.extra {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 14px;
		padding: 10px 0;
		border-bottom: 1px solid var(--rule);
	}
	.body {
		flex: 1 1 180px;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.price-input {
		width: 7em;
		flex: 0 0 auto;
	}
	.title {
		font-size: 22px;
		overflow-wrap: anywhere;
	}
	.title.struck {
		color: var(--faint);
		text-decoration: line-through;
		text-decoration-color: var(--gold);
		text-decoration-thickness: 2px;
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
	.actions form.pick {
		display: flex;
		flex-wrap: nowrap;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}
	.edit {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		flex: 1 1 100%;
	}
	.title-input {
		flex: 1 1 200px;
		min-width: 0;
		height: 40px;
		font-size: 19px;
	}
	.occ {
		width: auto;
		min-width: 0;
		height: 40px;
		font-family: var(--font-ui);
		font-size: 15px;
		max-width: 170px;
	}
	.full {
		flex-basis: 100%;
		margin: 0;
	}
	.from-pick {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
	}
	.from-pick fieldset {
		border: 0;
		margin: 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 6px 18px;
	}
	.from-pick legend {
		padding: 0;
		margin-bottom: 6px;
	}
	.who-from {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 16px;
	}
	.hint {
		margin: 0;
		font-size: 14px;
	}
</style>
