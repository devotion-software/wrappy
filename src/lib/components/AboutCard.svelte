<script lang="ts">
	import Sheet from '#lib/components/ui/Sheet.svelte';
	import { birthdayLabel } from '#lib/format';
	import type { About } from '#lib/server/about';

	/** Someone's "About me", for people choosing presents for them. */
	interface Props {
		about: About;
		/** First name, for the heading. */
		name: string;
		/** Without its own sheet, to sit inside another card. */
		plain?: boolean;
	}
	let { about, name, plain = false }: Props = $props();

	const rows = $derived(
		[
			{ label: 'Sizes', value: about.sizes },
			{ label: 'Favourite colours', value: about.colours },
			{ label: 'Loves', value: about.likes },
			{ label: 'Best avoided', value: about.avoid },
			{ label: 'Birthday', value: about.birthday ? birthdayLabel(about.birthday) : null }
		].filter((r) => r.value)
	);
</script>

{#snippet body()}
	<h2 class="hand h2">About {name}</h2>
	<dl>
		{#each rows as r (r.label)}
			<div>
				<dt>{r.label}</dt>
				<dd class="write">{r.value}</dd>
			</div>
		{/each}
	</dl>
{/snippet}

{#if plain}
	<div class="about-plain">{@render body()}</div>
{:else}
	<Sheet margin={false} padding="20px 24px" class="about-card">{@render body()}</Sheet>
{/if}

<style>
	.h2 {
		margin: 0 0 6px;
		font-size: 30px;
	}
	.about-plain {
		margin: 4px 0 16px;
	}
	.about-plain .h2 {
		font-size: 26px;
	}
	dl {
		margin: 0;
		display: flex;
		flex-direction: column;
	}
	dl > div {
		padding: 8px 0;
		border-bottom: 1px solid var(--rule);
	}
	dl > div:last-child {
		border-bottom: 0;
	}
	dt {
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--muted);
	}
	dd {
		margin: 2px 0 0;
		font-size: 19px;
		line-height: 1.3;
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
</style>
