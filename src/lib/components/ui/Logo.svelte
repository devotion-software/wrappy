<script lang="ts">
	interface Props {
		href?: string;
		size?: 'sm' | 'md';
	}
	let { href = '/', size = 'md' }: Props = $props();
	const uid = $props.id();
	const maskId = `logo-gap-${uid}`;
	const heart = 'M12 21C4 15.5 1 11 3 7C4.6 3.8 9 3.4 12 7C15 3.4 19.4 3.8 21 7C23 11 20 15.5 12 21Z';
</script>

<a {href} class="logo {size}">
	<svg viewBox="20 22 80 80" aria-hidden="true">
		<defs>
			<mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="120" height="120">
				<rect width="120" height="120" fill="#fff" />
				<path
					transform="translate(45.3 20.4) scale(1.222)"
					d={heart}
					fill="#000"
					stroke="#000"
					stroke-width="3.3"
				/>
			</mask>
		</defs>
		<g mask="url(#{maskId})">
			<circle class="ring" cx="60" cy="66" r="28" fill="none" stroke-width="8" />
			<g class="gift" fill="none" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
				<rect x="46" y="57" width="28" height="8" rx="2" />
				<rect x="48" y="65" width="24" height="15" rx="2" />
				<path d="M60 57V80" />
				<path d="M60 56C57 49 50 50 53 55Z" />
				<path d="M60 56C63 49 70 50 67 55Z" />
			</g>
		</g>
		<path class="heart" transform="translate(45.3 20.4) scale(1.222)" d={heart} />
	</svg>
	<span>wrappy</span>
</a>

<style>
	.logo {
		display: flex;
		align-items: center;
		gap: 8px;
		text-decoration: none;
		color: var(--ink);
	}
	span {
		font-family: var(--font-hand);
		font-weight: 700;
		line-height: 1;
		font-size: 34px;
	}
	svg {
		width: 32px;
		height: 32px;
		flex: none;
		--logo-ring: #b06f00;
		--logo-heart: #e0445a;
		--logo-gift: #b06f00;
	}
	:global(:root[data-theme='dark']) svg {
		--logo-ring: #f2b23a;
		--logo-heart: #ffffff;
		--logo-gift: #ffffff;
	}
	@media (prefers-color-scheme: dark) {
		:global(:root:not([data-theme='light'])) svg {
			--logo-ring: #f2b23a;
			--logo-heart: #ffffff;
			--logo-gift: #ffffff;
		}
	}
	.ring {
		stroke: var(--logo-ring);
	}
	.heart {
		fill: var(--logo-heart);
	}
	.gift {
		stroke: var(--logo-gift);
	}
	.sm span {
		font-size: 32px;
	}
	.sm svg {
		width: 30px;
		height: 30px;
	}
</style>
