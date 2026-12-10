<script lang="ts">
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '$app/forms';
	import { refreshAll } from '$app/navigation';
	import { ask } from '#lib/confirm.svelte';
	import { announce } from '#lib/announce.svelte';
	import Sheet from '#lib/components/ui/Sheet.svelte';
	import Avatar from '#lib/components/ui/Avatar.svelte';
	import Icon from '#lib/components/ui/Icon.svelte';
	import { CURRENCIES, formatDate, formatPrice, joinNames, plural } from '#lib/format';
	import type { GivingPerson, GivingPresent } from '#lib/server/giving';

	let { data, form } = $props();

	const upcoming = $derived(data.people.filter((p) => !p.allGiven));
	const given = $derived(data.people.filter((p) => p.allGiven));
	const count = $derived(upcoming.reduce((n, p) => n + p.groups.reduce((m, g) => m + g.presents.filter((x) => !x.given).length, 0), 0));
	const toBuy = $derived(
		upcoming.reduce((n, p) => n + p.groups.reduce((m, g) => m + g.presents.filter((x) => x.status === 'buying').length, 0), 0)
	);

	const money = (amount: string, currency: string) => formatPrice(amount, currency) ?? amount;
	const spentText = (p: GivingPerson) => p.spent.map((s) => money(s.amount, s.currency)).join(' + ');
	/** Spending in the budget's currency; other currencies can't be compared, so they're left out. */
	const spentIn = (p: GivingPerson, currency: string) => Number(p.spent.find((s) => s.currency === currency)?.amount ?? 0);

	/** Who's had their budget form opened. */
	let editingBudget = $state<string | null>(null);
	/** Errors from the list's claim actions, keyed by present id. */
	let errors = $state<Record<string, string>>({});

	const presentHref = (x: GivingPresent) =>
		x.listId ? (x.kind === 'item' ? `/lists/${x.listId}/items/${x.id}` : `/lists/${x.listId}`) : null;

	/** Post to the list's own action, and show its error here (SvelteKit only fills `form` for this page's actions). */
	const listAction =
		(x: GivingPresent, confirmText?: string): SubmitFunction =>
		async ({ cancel, action }) => {
			if (confirmText && !(await ask(confirmText, { yes: "I'm not getting it" }))) return cancel();
			delete errors[x.id];
			return async ({ result, update }) => {
				if (result.type === 'redirect') return update();
				if (result.type === 'failure') {
					const d = result.data as { claimError?: { message: string }; extraError?: string } | undefined;
					errors[x.id] = d?.claimError?.message ?? d?.extraError ?? 'That didn’t work. Try again from the list.';
				} else if (result.type === 'error') {
					// Don't swap this page for the error page: say so on the row and refresh.
					errors[x.id] = result.error?.message ?? 'That didn’t work. Try again from the list.';
				}
				// Stay here (SvelteKit would otherwise go to the list the action belongs to) and refresh.
				await refreshAll();
				if (result.type === 'success')
					announce(/\/bought/.test(action.search) ? `Marked ${x.title} as bought.` : `You're not getting ${x.title} any more.`);
			};
		};

	const letGoText = (x: GivingPresent, name: string) =>
		x.group
			? `Stop chipping in towards ${x.title}? Your share comes off the total, so others can cover it.`
			: `Not getting ${x.title} after all? It goes back on ${name}'s list for someone else to get.`;
</script>

<svelte:head><title>Presents I'm giving — Wrappy</title></svelte:head>

<main class="container page">
	<div>
		<h1 class="hand">Presents I'm giving</h1>
		<p class="sub">
			Everything you've said you'll get, from everyone's lists in one place. Only you can see this page, budgets
			included.
		</p>
		{#if count}
			<p class="meta summary">
				{plural(count, 'present')} for {plural(upcoming.length, 'person', 'people')}{toBuy
					? ` · ${toBuy} still to buy`
					: ' · all bought'}
			</p>
		{/if}
	</div>

	{#each upcoming as p (p.id)}
		{@const first = p.name.split(' ')[0]}
		<Sheet tape margin={50} padding="20px 28px 22px 72px" class="sheet person">
			<div class="person-head">
				<Avatar name={p.name} size={44} />
				<div class="who">
					<h2 class="write name">{p.name}</h2>
					{#if p.next}<p class="meta">Next: {formatDate(p.next)}</p>{/if}
				</div>
				<div class="spend">
					{#if p.budget}
						{@const used = spentIn(p, p.budget.currency)}
						{@const cap = Number(p.budget.amount)}
						<p class="spend-line" class:over={used > cap}>
							<strong>{money(used.toFixed(2), p.budget.currency)}</strong> of {money(p.budget.amount, p.budget.currency)}
						</p>
						<div
							class="bar"
							role="meter"
							aria-label="Spent on {first}"
							aria-valuemin={0}
							aria-valuemax={cap}
							aria-valuenow={used}
						>
							<span style="width: {Math.min(100, (used / cap) * 100)}%" class:over={used > cap}></span>
						</div>
						{#if used > cap}<p class="meta over-note">{money((used - cap).toFixed(2), p.budget.currency)} over</p>{/if}
					{:else if p.spent.length}
						<p class="spend-line"><strong>{spentText(p)}</strong> so far</p>
					{/if}
					{#if p.unpriced}<p class="meta">+ {plural(p.unpriced, 'present')} with no price</p>{/if}
					<button
						type="button"
						class="btn btn-text budget-toggle"
						aria-expanded={editingBudget === p.id}
						onclick={() => (editingBudget = editingBudget === p.id ? null : p.id)}
					>
						{p.budget ? 'Change budget' : 'Set a budget'}
					</button>
				</div>
			</div>

			{#if editingBudget === p.id}
				<form
					method="POST"
					action="?/setBudget"
					class="budget-form"
					use:enhance={() =>
						async ({ result, update }) => {
							await update({ reset: false });
							if (result.type === 'success') {
								editingBudget = null;
								announce(`Saved the budget for ${first}.`);
							}
						}}
				>
					<input type="hidden" name="recipientId" value={p.id} />
					<div class="field">
						<label for="budget-{p.id}">Budget for {first}</label>
						<input
							id="budget-{p.id}"
							name="amount"
							class="line-input"
							inputmode="decimal"
							autocomplete="off"
							placeholder="e.g. 50"
							value={p.budget?.amount ?? ''}
						/>
					</div>
					<div class="field">
						<label for="budget-cur-{p.id}">Currency</label>
						<select id="budget-cur-{p.id}" name="currency" class="line-input">
							{#each CURRENCIES as c (c)}
								<option value={c} selected={c === (p.budget?.currency ?? data.currency)}>{c}</option>
							{/each}
						</select>
					</div>
					<button class="btn btn-dark">Save</button>
					{#if p.budget}<button class="btn btn-quiet" name="amount" value="">Remove</button>{/if}
					{#if form?.budgetError?.recipientId === p.id}
						<p class="field-error" role="alert">{form.budgetError.message}</p>
					{/if}
				</form>
			{/if}

			{#each p.groups as g (g.key)}
				<section class="group" aria-label={g.name ?? 'Not on a list you can see'}>
					<h3 class="group-head">
						{#if g.name && g.listId}
							<a href="/lists/{g.listId}">{g.name}</a>
						{:else}
							{g.name ?? 'Not on a list you can see'}
						{/if}
						{#if g.date}<span class="meta"> · {formatDate(g.date)}</span>{/if}
					</h3>
					<ul class="presents">
						{#each g.presents as x (x.kind + x.id)}
							{@const href = presentHref(x)}
							<li class="present" class:done={x.given}>
								{#if x.cover}
									<img src={x.cover} alt="" class="thumb" loading="lazy" />
								{:else}
									<span class="thumb blank" aria-hidden="true"><Icon name={x.kind === 'idea' ? 'edit' : 'list'} size={18} /></span>
								{/if}
								<div class="what">
									<p class="write title">
										{#if href}<a {href}>{x.title}</a>{:else}{x.title}{/if}
									</p>
									<p class="meta">
										{#if x.kind === 'idea' && !x.by}<span>your idea</span>{/if}
										{#if x.by}
											<span>{x.by} {x.status === 'bought' ? 'bought it' : "is getting it"}, from you too</span>
										{:else if x.with.length}
											<span>from you & {joinNames(x.with)}</span>
										{/if}
										{#if x.group}
											<span>you're chipping in {money(x.group.mine, x.currency)} of {money(x.group.target, x.currency)}</span>
										{:else if x.cost}
											<span>{money(x.cost, x.currency)}</span>
										{/if}
										{#if x.link}<a href={x.link.url} target="_blank" rel="noopener noreferrer nofollow" class="shop"
												><Icon name="link" size={13} />{x.link.host}</a
											>{/if}
										{#if !x.listId}<span>no longer on a list you can see</span>{/if}
									</p>
									{#if errors[x.id]}<p class="field-error" role="alert">{errors[x.id]}</p>{/if}
								</div>
								<span class="status {x.given ? 'given' : x.status}">
									{x.given ? 'Given' : x.status === 'bought' ? 'Bought' : 'Reserved'}
								</span>
								{#if !x.given && x.listId && !x.by}
									<div class="actions">
										{#if x.status === 'buying'}
											<form method="POST" action="/lists/{x.listId}?/{x.kind === 'item' ? 'bought' : 'boughtExtra'}" use:enhance={listAction(x)}>
												<input type="hidden" name={x.kind === 'item' ? 'itemId' : 'extraId'} value={x.id} />
												<button class="btn btn-outline btn-sm">Mark as bought</button>
											</form>
										{/if}
										<form
											method="POST"
											action="/lists/{x.listId}?/{x.kind === 'item' ? 'unclaim' : 'unclaimExtra'}"
											use:enhance={listAction(x, letGoText(x, first))}
										>
											<input type="hidden" name={x.kind === 'item' ? 'itemId' : 'extraId'} value={x.id} />
											<button class="btn btn-text let-go">Not getting it</button>
										</form>
									</div>
								{/if}
							</li>
						{/each}
					</ul>
				</section>
			{/each}
		</Sheet>
	{:else}
		<Sheet tape margin={50} padding="24px 28px 24px 72px" class="sheet">
			<p class="empty">
				Nothing yet. When you press “I'll get it” on someone's list, it shows up here so you can keep track.
			</p>
			<a href="/friends" class="btn btn-primary btn-md self-start">Find friends' lists</a>
		</Sheet>
	{/each}

	{#if given.length}
		<details class="given-section">
			<summary class="hand h2">Already given <span class="meta">({given.length})</span></summary>
			<Sheet margin={50} padding="14px 28px 14px 72px" class="sheet">
				{#each given as p (p.id)}
					<div class="given-row">
						<Avatar name={p.name} size={32} />
						<div class="who">
							<p class="write name small">{p.name}</p>
							<p class="meta">
								{p.groups.flatMap((g) => g.presents.map((x) => x.title)).join(', ')}{p.spent.length
									? ` · ${spentText(p)}`
									: ''}
							</p>
						</div>
					</div>
				{/each}
			</Sheet>
		</details>
	{/if}
</main>

<style>
	.page {
		padding-top: 48px;
		padding-bottom: 80px;
		display: flex;
		flex-direction: column;
		gap: 28px;
		max-width: 820px;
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
	.summary {
		margin: 10px 0 0;
	}
	.person-head {
		display: flex;
		align-items: flex-start;
		gap: 14px;
		padding-bottom: 6px;
	}
	.who {
		flex: 1;
		min-width: 0;
	}
	.who p,
	.who h2 {
		margin: 0;
	}
	.name {
		font-size: 26px;
		font-weight: 400;
		line-height: 1.2;
	}
	.name.small {
		font-size: 20px;
	}
	.spend {
		flex: none;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 4px;
		min-width: 160px;
	}
	.spend p {
		margin: 0;
	}
	.spend-line {
		font-size: 15px;
		color: var(--ink2);
	}
	.spend-line strong {
		color: var(--ink);
	}
	.spend-line.over strong,
	.over-note {
		color: var(--danger);
	}
	.bar {
		width: 160px;
		height: 6px;
		border-radius: 999px;
		background: var(--rule);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		background: var(--gold);
		border-radius: inherit;
		transition: width 0.3s;
	}
	.bar span.over {
		background: var(--danger);
	}
	.budget-toggle {
		height: 30px;
		padding: 0 2px;
		font-size: 14px;
	}
	.budget-form {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 12px 16px;
		padding: 10px 0 14px;
		border-bottom: 1px solid var(--rule);
	}
	.budget-form .field {
		flex: 0 1 140px;
	}
	.budget-form input,
	.budget-form select {
		font-size: 20px;
	}
	.budget-form .field-error {
		flex-basis: 100%;
		margin: 0;
	}
	.group {
		padding-top: 14px;
	}
	.group-head {
		margin: 0 0 4px;
		font-family: var(--font-ui);
		font-size: 13px;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--muted);
	}
	.group-head a {
		color: inherit;
	}
	.group-head .meta {
		text-transform: none;
		letter-spacing: 0;
		font-weight: 400;
	}
	.presents {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.present {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 0;
		border-bottom: 1px solid var(--rule);
	}
	.present:last-child {
		border-bottom: 0;
	}
	.present.done .title {
		color: var(--muted);
	}
	.thumb {
		width: 44px;
		height: 44px;
		flex: none;
		border-radius: 4px;
		object-fit: contain;
		background: var(--desk);
	}
	.thumb.blank {
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--faint);
	}
	.what {
		flex: 1;
		min-width: 0;
	}
	.what p {
		margin: 0;
	}
	.title {
		font-size: 20px;
		line-height: 1.25;
		overflow-wrap: anywhere;
	}
	.title a {
		color: inherit;
		text-decoration: none;
	}
	.title a:hover {
		text-decoration: underline;
	}
	.what .meta {
		display: flex;
		flex-wrap: wrap;
		gap: 2px 10px;
	}
	.shop {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		color: inherit;
	}
	.status {
		flex: none;
		font-size: 12px;
		font-weight: 600;
		padding: 3px 9px;
		border-radius: 999px;
		background: var(--desk);
		color: var(--ink2);
	}
	.status.bought {
		background: var(--gold-soft);
		color: var(--gold-text);
	}
	.status.given {
		background: transparent;
		color: var(--muted);
		border: 1px solid var(--line);
	}
	.actions {
		flex: none;
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.btn-sm {
		height: 34px;
		padding: 0 12px;
		font-size: 14px;
	}
	.let-go {
		height: 30px;
		padding: 0 2px;
		font-size: 13px;
		color: var(--muted);
	}
	.empty {
		margin: 0 0 16px;
		font-size: 16px;
		color: var(--ink2);
	}
	.self-start {
		align-self: flex-start;
	}
	.given-section summary {
		cursor: pointer;
		font-size: 36px;
		margin-bottom: 14px;
	}
	.given-section summary .meta {
		font-family: var(--font-ui);
		font-size: 15px;
	}
	.given-row {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 8px 0;
		border-bottom: 1px solid var(--rule);
	}
	.given-row:last-child {
		border-bottom: 0;
	}
	@media (max-width: 600px) {
		h1 {
			font-size: 48px;
		}
		.page :global(.sheet) {
			padding: 18px 16px 18px 40px !important;
		}
		.page :global(.sheet > .margin) {
			left: 24px !important;
		}
		.person-head {
			flex-wrap: wrap;
		}
		.spend {
			align-items: flex-start;
			flex-basis: 100%;
			padding-left: 58px;
		}
		.present {
			flex-wrap: wrap;
		}
		.actions {
			flex-basis: 100%;
			padding-left: 56px;
		}
	}
</style>
