<script lang="ts">
	import { enhance } from '$app/forms';
	import { app } from '#lib/ready.svelte';
	import { askFirst } from '#lib/confirm.svelte';
	import { announce } from '#lib/announce.svelte';
	import { reducedMotion, writeIn } from '#lib/motion';
	import Sheet from '#lib/components/ui/Sheet.svelte';
	import StickyNote from '#lib/components/ui/StickyNote.svelte';
	import Checkbox from '#lib/components/ui/Checkbox.svelte';
	import Icon from '#lib/components/ui/Icon.svelte';
	import { tiltFor } from '#lib/format';

	let { data } = $props();
	const s = $derived(data.santa);
	const waiting = $derived(data.people.filter((p) => !p.opened));
	const openedCount = $derived(data.people.length - waiting.length);

	/** Who's opening now: picked, but not ticked off yet. */
	let pickedId = $state<string | null>(null);
	/** Who just opened theirs, to show who it was from. */
	let justOpenedId = $state<string | null>(null);
	/** The name on the note while the hat is being shaken. */
	let rolling = $state<string | null>(null);
	let busy = $state(false);

	const picked = $derived(data.people.find((p) => p.id === pickedId && !p.opened) ?? null);
	const justOpened = $derived(data.people.find((p) => p.id === justOpenedId && p.opened) ?? null);
	const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

	/** Pick someone who hasn't opened theirs yet, shuffling through names first. */
	async function pick() {
		const pool = waiting.filter((p) => p.id !== pickedId || waiting.length === 1);
		if (!pool.length) return;
		const chosen = pool[Math.floor(Math.random() * pool.length)];
		justOpenedId = null;
		pickedId = null;
		if (!reducedMotion() && waiting.length > 1) {
			// Fast at first, slowing down like a wheel, ending on the chosen name.
			const steps = 18 + Math.floor(Math.random() * 6);
			let last = '';
			for (let i = 0; i < steps; i++) {
				const options = waiting.filter((p) => p.name !== last);
				last = (options[Math.floor(Math.random() * options.length)] ?? waiting[0]).name;
				rolling = last;
				await sleep(45 + Math.pow(i / steps, 2.2) * 320);
			}
		}
		rolling = null;
		pickedId = chosen.id;
		announce(`${chosen.name}, open your present!`);
	}

	const openedEnhance = ({ formData }: { formData: FormData }) => {
		busy = true;
		const id = String(formData.get('userId'));
		return async ({ result, update }: { result: { type: string }; update: (o?: { reset?: boolean }) => Promise<void> }) => {
			await update({ reset: false });
			busy = false;
			if (result.type === 'success') {
				if (pickedId === id) {
					pickedId = null;
					justOpenedId = id;
				}
				const p = data.people.find((x) => x.id === id);
				if (p?.opened && p.from) announce(`${p.name}'s present was from ${p.from}.`);
			}
		};
	};
	const busyEnhance = () => {
		busy = true;
		return async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
			await update({ reset: false });
			busy = false;
		};
	};
	const confirmReset = askFirst(
		'Start again? Everyone goes back in the hat.',
		{ yes: 'Start again' },
		() => {
			pickedId = null;
			justOpenedId = null;
			return busyEnhance();
		}
	);
</script>

<svelte:head><title>Opening presents — {s.name}</title></svelte:head>

<main class="container page">
	<a href="/santa/{s.id}" class="back"><Icon name="arrow-left" size={16} strokeWidth={2} />{s.name}</a>

	<div class="title">
		<h1 class="hand">Opening presents</h1>
		{#if s.drawn}
			<p class="meta sub">{s.name} · {openedCount} of {data.people.length} opened</p>
		{/if}
	</div>

	{#if !s.drawn}
		<Sheet margin={false} padding="24px">
			<p class="copy">Draw names first. Once everyone has their present, come back here to open them one at a time.</p>
			<a href="/santa/{s.id}" class="btn btn-dark">Back to {s.name}</a>
		</Sheet>
	{:else}
		<div class="with-aside">
			<section class="stage" aria-label="Who's opening">
				<StickyNote tilt={-0.8} padding="40px 32px 32px">
					<div class="note-body">
						{#if rolling}
							<p class="hand name rolling" aria-hidden="true">{rolling}</p>
							<p class="copy">Shaking the hat…</p>
						{:else if picked}
							<p class="hand name">{picked.name}</p>
							<p class="copy">It's your turn — open your present!</p>
							<div class="actions">
								<form method="POST" action="?/opened" use:enhance={openedEnhance}>
									<input type="hidden" name="userId" value={picked.id} />
									<button class="btn btn-primary btn-lg" disabled={busy}><Icon name="tick" strokeWidth={2.4} />They've opened it</button>
								</form>
								{#if waiting.length > 1}
									<button type="button" class="btn btn-text" onclick={pick} disabled={busy}>Pick someone else</button>
								{/if}
							</div>
						{:else}
							{#if justOpened}
								<p class="hand name small">{justOpened.name}'s present</p>
								{#if justOpened.from}
									<p class="hand from" in:writeIn={{ duration: 900 }}>was from {justOpened.from}</p>
								{/if}
							{:else if !waiting.length}
								<p class="hand name small">That's everyone!</p>
							{:else}
								<p class="hand name small">{openedCount ? "Who's next?" : "Who's first?"}</p>
							{/if}
							{#if waiting.length}
								<div class="actions">
									<button type="button" class="btn btn-primary btn-lg" onclick={pick} disabled={busy || !app.ready}
										><Icon name="shuffle" strokeWidth={2} />{openedCount ? 'Pick the next person' : 'Pick someone'}</button
									>
								</div>
								<p class="meta">{waiting.length} still to open</p>
							{:else}
								<p class="copy">Everyone has opened their present. Happy holidays!</p>
							{/if}
						{/if}
					</div>
				</StickyNote>
			</section>

			<aside>
				<Sheet margin={false} padding="20px 24px">
					<form method="POST" action="?/reveal" use:enhance={busyEnhance}>
						<label class="reveal">
							<input
								type="checkbox"
								name="reveal"
								checked={s.reveal}
								disabled={busy}
								onchange={(e) => e.currentTarget.form?.requestSubmit()}
							/>
							<span>Show who each present was from once it's opened</span>
						</label>
						<noscript><button class="btn btn-outline">Save</button></noscript>
					</form>
					<p class="meta hint">
						{s.reveal
							? "Everyone's Santa is shown here as their present is opened, so put this screen where people can see it."
							: 'Off: Santas stay secret, even from you.'}
					</p>
				</Sheet>

				<Sheet margin={false} padding="12px 24px 16px">
					<h2 class="hand h2">Everyone</h2>
					<ul class="people">
						{#each data.people as p (p.id)}
							<li>
								<form method="POST" action={p.opened ? '?/unopened' : '?/opened'} use:enhance={openedEnhance}>
									<input type="hidden" name="userId" value={p.id} />
									<button class="person" aria-pressed={p.opened} disabled={busy} aria-label="{p.name}: {p.opened ? 'opened, tap to undo' : 'mark as opened'}">
										<Checkbox checked={p.opened} size={22} tilt={tiltFor(p.id)} />
										<span class="who">
											<span class="write" class:done={p.opened}>{p.name}</span>
											{#if p.from}<span class="meta">from {p.from}</span>{/if}
										</span>
										{#if p.id === pickedId}<span class="meta now">opening now</span>{/if}
									</button>
								</form>
							</li>
						{/each}
					</ul>
					{#if openedCount}
						<form method="POST" action="?/reset" use:enhance={confirmReset}>
							<button class="btn btn-text reset-btn" disabled={busy || !app.ready}>Start again</button>
						</form>
					{/if}
				</Sheet>
			</aside>
		</div>
	{/if}
</main>

<style>
	.page {
		padding-top: 32px;
		padding-bottom: 80px;
		display: flex;
		flex-direction: column;
		gap: 20px;
		max-width: 1140px;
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
		margin: 0;
		font-size: 60px;
	}
	.sub {
		margin: 4px 0 0;
		font-size: 15px;
	}
	.with-aside {
		display: flex;
		flex-wrap: wrap;
		gap: 32px;
		align-items: flex-start;
	}
	.stage {
		flex: 999 1 480px;
		min-width: 0;
	}
	aside {
		flex: 1 1 300px;
		display: flex;
		flex-direction: column;
		gap: 20px;
	}
	.note-body {
		min-height: 300px;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		text-align: center;
		gap: 10px;
	}
	.name {
		margin: 0;
		font-size: clamp(48px, 9vw, 88px);
		line-height: 1.05;
		overflow-wrap: anywhere;
	}
	.name.small {
		font-size: clamp(36px, 6vw, 56px);
	}
	.name.rolling {
		color: var(--ink2);
	}
	.from {
		margin: 0;
		font-size: clamp(32px, 5vw, 48px);
		color: var(--gold-text);
	}
	.copy {
		margin: 0;
		font-size: 16px;
		color: var(--ink2);
	}
	.actions {
		margin-top: 14px;
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		align-items: center;
		gap: 8px 16px;
	}
	.actions form {
		margin: 0;
	}
	.reveal {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		font-size: 15px;
		cursor: pointer;
	}
	.reveal input {
		width: 18px;
		height: 18px;
		accent-color: var(--gold);
		flex: none;
	}
	.hint {
		margin: 4px 0 0;
		font-size: 14px;
		line-height: 1.5;
	}
	.h2 {
		margin: 0 0 4px;
		font-size: 30px;
	}
	.people {
		list-style: none;
		margin: 0 0 8px;
		padding: 0;
	}
	.people form {
		margin: 0;
	}
	.person {
		width: 100%;
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 0;
		border: 0;
		border-bottom: 1px solid var(--rule);
		background: none;
		color: var(--ink);
		text-align: left;
		cursor: pointer;
		font: inherit;
	}
	.who {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.who .write {
		font-size: 21px;
	}
	.who .done {
		color: var(--faint);
		text-decoration: line-through;
		text-decoration-color: var(--gold);
		text-decoration-thickness: 2px;
	}
	.now {
		color: var(--gold-text);
	}
	.reset-btn {
		font-size: 14px;
	}
</style>
