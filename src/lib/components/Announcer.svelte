<script lang="ts">
	import { live } from '#lib/announce.svelte';
</script>

<!-- Read out by screen readers when it changes; see #lib/announce.svelte. -->
<div class="sr-only" role="status" aria-live="polite" aria-atomic="true" data-announcer>{live.text}</div>
