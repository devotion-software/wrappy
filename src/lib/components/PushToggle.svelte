<script lang="ts">
	import { onMount } from 'svelte';
	import { announce } from '#lib/announce.svelte';

	/** Turn notifications on or off for this browser. `key` is the server's public VAPID key. */
	let { key }: { key: string } = $props();

	type State = 'loading' | 'unsupported' | 'install' | 'blocked' | 'off' | 'on';
	let status = $state<State>('loading');
	let busy = $state(false);
	let note = $state('');

	/** The VAPID key as the bytes pushManager.subscribe wants. */
	function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
		const b64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
		const raw = atob(b64);
		const out = new Uint8Array(new ArrayBuffer(raw.length));
		for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
		return out;
	}

	const send = (method: 'POST' | 'DELETE', body: unknown) =>
		fetch('/api/push', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

	async function registration() {
		return navigator.serviceWorker.ready;
	}

	onMount(async () => {
		if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
			// iPhones and iPads only allow notifications once Wrappy is on the home screen.
			const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
			status = ios ? 'install' : 'unsupported';
			return;
		}
		if (Notification.permission === 'denied') return void (status = 'blocked');
		const sub = await (await registration()).pushManager.getSubscription();
		if (!sub) return void (status = 'off');
		// The browser has one; make sure it's ours, for this account.
		const res = await fetch(`/api/push?endpoint=${encodeURIComponent(sub.endpoint)}`);
		status = res.ok && (await res.json()).on ? 'on' : 'off';
	});

	async function turnOn() {
		busy = true;
		note = '';
		try {
			const permission = await Notification.requestPermission();
			if (permission !== 'granted') {
				status = permission === 'denied' ? 'blocked' : 'off';
				return;
			}
			const reg = await registration();
			const sub =
				(await reg.pushManager.getSubscription()) ??
				(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
			const res = await send('POST', { subscription: sub.toJSON() });
			if (!res.ok) throw new Error(await res.text());
			status = 'on';
			announce('Notifications are on for this device.');
		} catch {
			note = "That didn't work. Try again, or check this browser allows notifications.";
		} finally {
			busy = false;
		}
	}

	async function turnOff() {
		busy = true;
		note = '';
		try {
			const sub = await (await registration()).pushManager.getSubscription();
			if (sub) {
				await send('DELETE', { endpoint: sub.endpoint });
				await sub.unsubscribe();
			}
			status = 'off';
			announce('Notifications are off for this device.');
		} finally {
			busy = false;
		}
	}

	async function test() {
		busy = true;
		const res = await fetch('/api/push/test', { method: 'POST' });
		busy = false;
		note = res.ok ? 'Sent. It should arrive in a few seconds.' : res.status === 429 ? "That's a lot of tests. Try again later." : "Couldn't send one just now.";
	}
</script>

<div class="push">
	{#if status === 'loading'}
		<p class="meta">Checking this device…</p>
	{:else if status === 'unsupported'}
		<p class="meta">This browser can't show notifications from websites.</p>
	{:else if status === 'install'}
		<p class="meta">
			On an iPhone or iPad, add Wrappy to your home screen first (Share, then Add to Home Screen), then open it from there and
			come back here.
		</p>
	{:else if status === 'blocked'}
		<p class="meta">Notifications are blocked for Wrappy in this browser. Allow them in the browser's site settings, then reload.</p>
	{:else if status === 'on'}
		<p class="status"><span class="dot" aria-hidden="true"></span>On for this device</p>
		<div class="row-actions">
			<button class="btn btn-outline" onclick={test} disabled={busy}>Send a test</button>
			<button class="btn btn-text" onclick={turnOff} disabled={busy}>Turn off</button>
		</div>
	{:else}
		<button class="btn btn-outline" onclick={turnOn} disabled={busy}>Turn on for this device</button>
	{/if}
	{#if note}<p class="meta" role="status">{note}</p>{/if}
</div>

<style>
	.push {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 10px;
	}
	.push p {
		margin: 0;
	}
	.status {
		display: flex;
		align-items: center;
		gap: 8px;
		font-weight: 600;
	}
	.dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--gold);
	}
	.row-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
</style>
