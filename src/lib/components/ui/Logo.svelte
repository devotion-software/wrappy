<script lang="ts">
	import markLight from '$lib/assets/wrappy-transparent-light.svg';
	import markDark from '$lib/assets/wrappy-transparent-dark.svg';

	interface Props {
		href?: string;
		size?: 'sm' | 'md';
	}
	let { href = '/', size = 'md' }: Props = $props();
</script>

<a {href} class="logo {size}">
	<img class="mark light" src={markLight} alt="" />
	<img class="mark dark" src={markDark} alt="" />
	<span>wrappy</span>
</a>

<style>
	.logo {
		display: flex;
		align-items: center;
		gap: 8px;
		text-decoration: none;
		color: var(--ink);
		/* Visible size of the ring and heart. */
		--mark: 32px;
	}
	span {
		font-family: var(--font-hand);
		font-weight: 700;
		line-height: 1;
		font-size: 34px;
	}
	/* The icon file has space around the ring and heart; size the file so the ring and
	   heart are --mark tall, and pull the surrounding space in with negative margins. */
	.mark {
		flex: none;
		width: calc(var(--mark) * 1.5);
		height: calc(var(--mark) * 1.5);
		margin: calc(var(--mark) * -0.275) calc(var(--mark) * -0.25) calc(var(--mark) * -0.225);
	}
	.dark {
		display: none;
	}
	:global(:root[data-theme='dark']) .light {
		display: none;
	}
	:global(:root[data-theme='dark']) .dark {
		display: block;
	}
	@media (prefers-color-scheme: dark) {
		:global(:root:not([data-theme='light'])) .light {
			display: none;
		}
		:global(:root:not([data-theme='light'])) .dark {
			display: block;
		}
	}
	.sm {
		--mark: 30px;
	}
	.sm span {
		font-size: 32px;
	}
</style>
