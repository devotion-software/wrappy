<script lang="ts">
	import Sheet from '#lib/components/ui/Sheet.svelte';
	import ListSettingsFields from '#lib/components/ListSettingsFields.svelte';
	import Icon from '#lib/components/ui/Icon.svelte';
	import { formatDate, plural } from '#lib/format';

	let { data, form } = $props();
	const copy = $derived(data.copy);
	/** Ticked by default: everything you haven't been given. After a failed submit, what you'd picked. */
	const picked = (id: string, received: boolean) => (form?.picked ? form.picked.includes(id) : !received);
</script>

<svelte:head><title>New list — Wrappy</title></svelte:head>

<main class="container page">
	{#if copy}
		<a href="/lists/{copy.from.id}" class="back"><Icon name="arrow-left" size={16} strokeWidth={2} />{copy.from.title}</a>
	{:else}
		<a href="/lists" class="back"><Icon name="arrow-left" size={16} strokeWidth={2} />All lists</a>
	{/if}
	<Sheet tape margin={50} padding="44px 40px 36px 72px" class="sheet">
		<h1 class="hand">Start a new list</h1>
		{#if copy}<p class="sub">Starting from <strong>{copy.from.title}</strong>. Change anything you like.</p>{/if}
		<form method="POST" class="stack">
			<ListSettingsFields values={form?.values ?? copy?.values} />

			{#if copy?.occasions.length}
				<div class="field">
					<span class="label">Occasions</span>
					<p class="meta">
						Carried over to their next dates: {copy.occasions.map((o) => `${o.name} ${formatDate(o.date)}`).join(', ')}.
					</p>
				</div>
			{/if}

			{#if copy?.items.length}
				<fieldset class="items">
					<legend class="label">Items to bring across</legend>
					<p class="meta">
						Ones you've already been given start unticked. Each one you bring is a fresh copy, so nobody's old reservation carries
						over.
					</p>
					<ul>
						{#each copy.items as it (it.id)}
							<li>
								<label>
									<input type="checkbox" name="itemId" value={it.id} checked={picked(it.id, it.received)} />
									{#if it.cover}<img src={it.cover} alt="" class="thumb" />{/if}
									<span class="write title">{it.title}</span>
									{#if it.received}<span class="tag">received</span>{/if}
								</label>
							</li>
						{/each}
					</ul>
				</fieldset>
			{/if}

			{#if form?.error}<p class="field-error" role="alert">{form.error}</p>{/if}
			<button class="btn btn-primary btn-lg">Create list</button>
			{#if copy}<p class="meta">{copy.from.title} stays as it is{copy.items.length ? `, with its ${plural(copy.items.length, 'item')}` : ''}.</p>{/if}
		</form>
	</Sheet>
</main>

<style>
	.page {
		padding-top: 32px;
		padding-bottom: 80px;
		display: flex;
		flex-direction: column;
		gap: 28px;
		max-width: 720px;
	}
	.back {
		align-self: flex-start;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 14px;
		color: var(--ink2);
		text-decoration: none;
		min-height: 44px;
	}
	h1 {
		margin: 0 0 28px;
		font-size: 56px;
	}
	.sub {
		margin: -16px 0 24px;
		font-size: 15px;
		color: var(--ink2);
	}
	.stack {
		display: flex;
		flex-direction: column;
		gap: 22px;
	}
	.stack .btn {
		align-self: flex-start;
	}
	.stack .meta {
		margin: 0;
	}
	.items {
		border: 0;
		margin: 0;
		padding: 0;
	}
	.items ul {
		list-style: none;
		margin: 8px 0 0;
		padding: 0;
	}
	.items li {
		border-bottom: 1px solid var(--rule);
	}
	.items label {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 48px;
		padding: 4px 0;
		cursor: pointer;
	}
	.items input {
		width: 18px;
		height: 18px;
		accent-color: var(--gold);
		flex: none;
	}
	.thumb {
		width: 36px;
		height: 36px;
		border-radius: 4px;
		object-fit: contain;
		background: var(--desk);
		flex: none;
	}
	.title {
		flex: 1;
		min-width: 0;
		font-size: 19px;
		overflow-wrap: anywhere;
	}
	.tag {
		flex: none;
		font-size: 12px;
		font-weight: 600;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--gold-soft);
		color: var(--gold-text);
	}
	@media (max-width: 520px) {
		.page :global(.sheet) {
			padding: 40px 20px 28px 48px !important;
		}
		.page :global(.sheet .margin) {
			left: 28px !important;
		}
	}
</style>
