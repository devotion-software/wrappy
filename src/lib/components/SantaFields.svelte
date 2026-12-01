<script lang="ts">
	import { page } from '$app/state';
	import { CURRENCIES, DEFAULT_CURRENCY } from '#lib/format';
	interface Props {
		values?: {
			name?: string;
			description?: string | null;
			priceLimit?: string | null;
			currency?: string;
			exchangeDate?: string | null;
			requireAddress?: boolean;
		};
	}
	let { values = {} }: Props = $props();
	// New ones start in the currency set on the account page.
	const fallbackCurrency = $derived(page.data.user?.currency ?? DEFAULT_CURRENCY);
</script>

<div class="field">
	<label for="name">Name</label>
	<input id="name" name="name" class="line-input" required maxlength="120" placeholder="Family Secret Santa" value={values.name ?? ''} />
</div>
<div class="field">
	<label for="description">Guidelines <span class="opt">(optional)</span></label>
	<textarea id="description" name="description" class="line-input area" rows="2" maxlength="2000" placeholder="Keep it fun and small — something that made you think of them!"
		>{values.description ?? ''}</textarea
	>
</div>
<div class="row">
	<div class="field grow">
		<label for="priceLimit">Budget <span class="opt">(optional)</span></label>
		<input id="priceLimit" name="priceLimit" class="line-input" inputmode="decimal" placeholder="20" value={values.priceLimit ?? ''} />
	</div>
	<div class="field">
		<label for="currency">Currency</label>
		<select id="currency" name="currency" class="line-input select">
			{#each CURRENCIES as c (c)}<option value={c} selected={(values.currency ?? fallbackCurrency) === c}>{c}</option>{/each}
		</select>
	</div>
</div>
<div class="field">
	<label for="exchangeDate">Gift swap date <span class="opt">(optional)</span></label>
	<input id="exchangeDate" name="exchangeDate" type="date" class="line-input date" value={values.exchangeDate ?? ''} />
</div>
<div>
	<label class="check">
		<input type="checkbox" name="requireAddress" checked={values.requireAddress ?? false} aria-describedby="requireAddress-hint" />
		<span>Ask everyone for their address</span>
	</label>
	<p id="requireAddress-hint" class="hint">For posting presents. Only the person who draws them sees it, and names can't be drawn until everyone has given one.</p>
</div>

<style>
	.check {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 44px;
		font-size: 15px;
		cursor: pointer;
	}
	.check input {
		width: 18px;
		height: 18px;
		margin: 0;
		accent-color: var(--gold);
	}
	.hint {
		margin: 0 0 0 28px;
		font-size: 13px;
		line-height: 1.45;
		color: var(--muted);
	}
	.opt {
		font-weight: 400;
		color: var(--muted);
	}
	.area {
		height: auto;
		min-height: 44px;
		padding-top: 8px;
		resize: vertical;
		font-size: 20px;
		line-height: 1.4;
	}
	.row {
		display: flex;
		gap: 16px;
		align-items: flex-end;
	}
	.grow {
		flex: 1;
	}
	.select {
		font-family: var(--font-ui);
		font-size: 16px;
		min-width: 90px;
	}
	.date {
		font-family: var(--font-ui);
		font-size: 17px;
		max-width: 240px;
	}
</style>
