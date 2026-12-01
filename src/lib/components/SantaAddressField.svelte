<script lang="ts">
	interface Props {
		value?: string | null;
		label?: string;
	}
	let { value = '', label = 'Your address' }: Props = $props();
</script>

<div class="field">
	<label for="address">{label}</label>
	<textarea
		id="address"
		name="address"
		class="line-input area"
		rows="4"
		maxlength="500"
		required
		autocomplete="street-address"
		placeholder={'1 Holly Lane\nLeeds\nLS1 1AA'}
		aria-describedby="address-hint">{value ?? ''}</textarea
	>
	<p id="address-hint" class="hint">Only the person who draws you will see this, so they can post your present.</p>
</div>

<style>
	.area {
		height: auto;
		min-height: 44px;
		padding-top: 8px;
		resize: vertical;
		font-size: 20px;
		line-height: 1.4;
	}
	.hint {
		margin: 6px 0 0;
		font-size: 13px;
		line-height: 1.45;
		color: var(--muted);
	}
</style>
