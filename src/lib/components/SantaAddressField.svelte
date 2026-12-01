<script lang="ts">
	interface Props {
		value?: string | null;
		label?: string;
		/** Element id; give each field on a page its own. */
		id?: string;
		required?: boolean;
		hint?: string;
		/** Off when someone types another person's address, so the browser doesn't offer their own. */
		autocomplete?: 'street-address' | 'off';
	}
	let {
		value = '',
		label = 'Your address',
		id = 'address',
		required = true,
		hint = 'Only the person who draws you will see this, so they can post your present.',
		autocomplete = 'street-address'
	}: Props = $props();
</script>

<div class="field">
	<label for={id}>{label}</label>
	<textarea
		{id}
		name="address"
		class="line-input area"
		rows="4"
		maxlength="500"
		{required}
		{autocomplete}
		placeholder={'1 Holly Lane\nLeeds\nLS1 1AA'}
		aria-describedby="{id}-hint">{value ?? ''}</textarea
	>
	<p id="{id}-hint" class="hint">{hint}</p>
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
