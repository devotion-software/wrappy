<script module lang="ts">
	/**
	 * Where each list was opened from in this tab (My lists, Friends, a profile…), so its back link
	 * returns there. Kept across the list's own item pages, which link back to the list.
	 */
	const cameFrom = new Map<string, { path: string; href: string }>();

	/** What to call a page we might go back to. */
	function backLabel(path: string, ownerName: string, ownerUsername: string | null): string | null {
		if (path === '/lists') return 'My lists';
		if (path === '/friends') return 'Friends';
		if (ownerUsername && path === `/u/${ownerUsername}`) return `${ownerName}'s lists`;
		if (path.startsWith('/u/')) return 'Back to profile';
		if (path.startsWith('/groups/')) return 'Back to group';
		if (path.startsWith('/santa')) return 'Back to Secret Santa';
		if (path.startsWith('/gifts')) return 'Presents received';
		if (path === '/giving') return "Presents I'm giving";
		if (path.startsWith('/items')) return 'My items';
		return null;
	}
</script>

<script lang="ts">
	import { app } from '#lib/ready.svelte';
	import { page } from '$app/state';
	import { enhance, deserialize } from '$app/forms';
	import { ask, askFirst, confirmSubmit } from '#lib/confirm.svelte';
	import { announce, actionName } from '#lib/announce.svelte';
	import { afterNavigate, invalidateAll } from '$app/navigation';
	import Sheet from '#lib/components/ui/Sheet.svelte';
	import Icon from '#lib/components/ui/Icon.svelte';
	import Checkbox from '#lib/components/ui/Checkbox.svelte';
	import ItemRow from '#lib/components/ItemRow.svelte';
	import ExtraRow from '#lib/components/ExtraRow.svelte';
	import SignInDialog from '#lib/components/SignInDialog.svelte';
	import AboutCard from '#lib/components/AboutCard.svelte';
	import SharePanel from '#lib/components/SharePanel.svelte';
	import ListSettingsFields from '#lib/components/ListSettingsFields.svelte';
	import PasteList from '#lib/components/PasteList.svelte';
	import { CURRENCIES, formatDate, formatPrice, plural } from '#lib/format';
	import { parsePastedList } from '#lib/pasteList';
	import { flip, slide } from '#lib/motion';

	let { data, form } = $props();
	// Just archived an item from its page: offer to undo.
	const archivedItem = $derived(data.isOwner ? page.url.searchParams.get('archived') : null);

	const mode = $derived(data.isOwner ? 'owner' : 'guest');
	const firstName = $derived(data.owner.name.split(' ')[0]);
	const isSanta = $derived(!!data.list.santaId);
	/** Guests who still need to sign in (or name themselves) reserve through the sign-in dialog. */
	const needsSignIn = $derived(!data.isOwner && !data.user?.name);
	let signInDialog = $state<SignInDialog>();

	// Remember the page this list was opened from, unless it was one of this list's own pages.
	let remembered = $state<{ path: string; href: string } | null>(null);
	afterNavigate(({ from, to }) => {
		const id = to?.params?.id;
		if (!id) return;
		// A full page load (a link followed before the app loaded, or a new tab) has no `from`, so use
		// the referrer instead.
		let fromUrl = from?.url ?? null;
		if (!fromUrl && document.referrer) {
			try {
				fromUrl = new URL(document.referrer);
			} catch {
				fromUrl = null;
			}
		}
		const path = fromUrl?.pathname;
		if (fromUrl && path && fromUrl.origin === location.origin && path !== `/lists/${id}` && !path.startsWith(`/lists/${id}/`)) {
			if (backLabel(path, data.owner.name, data.owner.username)) cameFrom.set(id, { path, href: path + fromUrl.search });
			else cameFrom.delete(id);
		}
		remembered = cameFrom.get(id) ?? null;
	});
	const back = $derived.by(() => {
		const label = remembered && backLabel(remembered.path, data.owner.name, data.owner.username);
		if (remembered && label) return { href: remembered.href, label };
		if (data.isOwner) return isSanta ? { href: `/santa/${data.list.santaId}`, label: 'Back to Secret Santa' } : { href: '/lists', label: 'All lists' };
		if (data.owner.username) return { href: `/u/${data.owner.username}`, label: `${data.owner.name}'s lists` };
		return null;
	});

	// Local order for drag-and-drop; re-synced whenever the server data changes. A writable
	// $derived (not $state + $effect) so the rows are in the server-rendered page too.
	let order = $derived(data.items.map((i) => i.id));
	const byId = $derived(new Map(data.items.map((i) => [i.id, i])));
	const rows = $derived(order.map((id) => byId.get(id)).filter((i) => !!i));
	const mostWanted = $derived(data.items.filter((i) => i.mostWanted).length);

	// Occasions: guests say which one a present is for; only unopened ones can be picked.
	const openOccasions = $derived(data.occasions.filter((o) => !o.opened));
	const defaultOccasion = $derived(data.suggestedOccasion);
	const occasionLabel = (id: string | null) => (id && data.occasionNames[id] ? ` · for ${data.occasionNames[id]}` : '');
	const confirmRemoveOcc = (name: string) =>
		askFirst(
			`Remove ${name} from this list?${openOccasions.length > 1 ? ' Anything friends have already got for it moves to your next occasion.' : ''}`,
			{ yes: 'Remove' },
			busyEnhance
		);
	const confirmOpen =
		(name: string) =>
		askFirst(`Opened your ${name} presents? You'll see what was bought for ${name}, and this can't be undone.`, { yes: "Yes, I've opened them" }, busyEnhance);

	let dragId = $state<string | null>(null);
	let armed = $state<string | null>(null);

	async function saveOrder() {
		const body = new FormData();
		body.set('order', JSON.stringify(order));
		const res = await fetch('?/reorder', { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
		deserialize(await res.text());
	}
	function moveTo(id: string, targetId: string, e: DragEvent) {
		if (id === targetId) return;
		const from = order.indexOf(id);
		const to = order.indexOf(targetId);
		// Only swap once the pointer is past the target's middle in the direction of travel. Rows glide
		// into place (animate:flip), so without this the target is still under the pointer mid-glide
		// and the two rows would swap back and forth.
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const mid = r.top + r.height / 2;
		if ((from < to && e.clientY < mid) || (from > to && e.clientY > mid)) return;
		const next = [...order];
		next.splice(from, 1);
		next.splice(to, 0, id);
		order = next;
	}
	function onHandleKey(e: KeyboardEvent, id: string) {
		const i = order.indexOf(id);
		const j = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : -1;
		if (j < 0 || j >= order.length) return;
		e.preventDefault();
		const next = [...order];
		[next[i], next[j]] = [next[j], next[i]];
		order = next;
		saveOrder();
		announce(`Moved to ${j + 1} of ${order.length}.`);
		queueMicrotask(() => document.getElementById(`handle-${id}`)?.focus());
	}

	let busy = $state(false);
	type Done = { type: string; data?: Record<string, any> };
	/** What to tell screen readers once an action on this page has worked. */
	function doneMessage(action: URL, formData: FormData, result: Done): string | null {
		if (result.type !== 'success') return null;
		const d = result.data ?? {};
		const field = (k: string) => String(formData.get(k) ?? '').trim();
		switch (actionName(action)) {
			case 'addWish':
				return d.found ? `Added ${d.found.title}.` : `Added ${field('wish')}.`;
			case 'addManual':
			case 'addExtra':
				return `Added ${field('title')}.`;
			case 'addExisting': {
				const n = formData.getAll('itemId').length;
				return `Added ${plural(n, 'item')} to the list.`;
			}
			case 'restoreItem':
				return 'Put it back on the list.';
			case 'addOccasion':
				return `Added ${field('name')}.`;
			case 'updateOccasion':
				return `Saved ${field('name')}.`;
			case 'removeOccasion':
				return 'Removed the occasion.';
			case 'openOccasion':
				return 'Opened. You can see what was bought for it now.';
			case 'settings':
				return 'Saved your changes.';
			case 'archive':
				return 'Archived the list.';
			default:
				return null;
		}
	}
	const busyEnhance = ({ action, formData }: { action: URL; formData: FormData }) => {
		busy = true;
		return async ({ update, result }: { update: (o?: { reset?: boolean }) => Promise<void>; result: Done }) => {
			await update();
			busy = false;
			const said = doneMessage(action, formData, result);
			if (said) announce(said);
		};
	};

	/** The occasion being renamed or re-dated, if any. Stays open if the save fails. */
	let editingOcc = $state<string | null>(null);
	const editOccEnhance = () => {
		busy = true;
		return async ({ result, update }: { result: { type: string }; update: (o?: { reset?: boolean }) => Promise<void> }) => {
			await update({ reset: false });
			busy = false;
			if (result.type === 'success') {
				editingOcc = null;
				announce('Saved the occasion.');
			}
		};
	};

	let picked = $state<string[]>([]);
	$effect(() => {
		picked = form?.found?.images?.slice(0, 1) ?? [];
	});
	let settingsOpen = $state(false);

	// SvelteKit moves focus to the page after a successful action; keep it in the add input
	// so the owner can type the next item straight away.
	let addInput = $state<HTMLInputElement>();
	const addEnhance = ({ action, formData }: { action: URL; formData: FormData }) => {
		busy = true;
		return async ({ update, result }: { update: (o?: { reset?: boolean }) => Promise<void>; result: Done }) => {
			await update();
			busy = false;
			addInput?.focus();
			const said = doneMessage(action, formData, result);
			if (said) announce(said);
			else if (result.type === 'failure' && result.data?.manualUrl) announce("We couldn't read that page. Add the details below.");
		};
	};

	// Pasting several lines into the add input opens the paste-a-list preview instead.
	let pasteOpen = $state(false);
	let pasteText = $state('');
	function onAddPaste(e: ClipboardEvent) {
		const text = e.clipboardData?.getData('text/plain') ?? '';
		if (parsePastedList(text).length < 2) return;
		e.preventDefault();
		pasteText = text;
		pasteOpen = true;
	}
</script>

<svelte:head><title>{data.list.title} — Wrappy</title></svelte:head>

<main class="container page">
	{#if back}
		<a href={back.href} class="back"><Icon name="arrow-left" size={16} strokeWidth={2} />{back.label}</a>
	{/if}

	<div class="title-row">
		<div>
			<h1 class="hand">{data.list.title}</h1>
			<p class="sub">
				{#if !data.isOwner && data.owner.username}<a href="/u/{data.owner.username}" class="owner-link">{data.owner.name}'s list</a
					>{' · '}{/if}{[
					data.isOwner ? 'Your list' : data.owner.username ? null : `${data.owner.name}'s list`,
					data.occasions.length
						? data.occasions.map((o) => `${o.name} ${formatDate(o.date)}`).join(', ')
						: formatDate(data.list.eventDate),
					plural(data.items.length, 'item'),
					data.santa ? `Secret Santa${data.santa.limit ? `, up to ${data.santa.limit}` : ''}` : null
				]
					.filter(Boolean)
					.join(' · ')}
				{#if data.occasions.length || data.list.eventDate}
					<a href="/lists/{data.list.id}/calendar.ics" class="calendar-link" download data-sveltekit-reload
						><Icon name="calendar" size={14} />Add to calendar</a
					>
				{/if}
			</p>
		</div>
	</div>

	{#if data.isOwner && !isSanta && (data.list.archived || data.list.isPast)}
		<form
			method="POST"
			action={data.list.archived ? '?/unarchive' : '?/archive'}
			class="archive-note"
			use:enhance={busyEnhance}
			in:slide
		>
			<Icon name={data.list.archived ? 'archive' : 'calendar'} size={18} />
			<p>
				{#if data.list.archived}
					This list is archived. It's off your lists page and profile, and friends won't see it in their lists.
				{:else}
					{formatDate(data.list.eventDate)} has been and gone. Archive this list to tidy it away — your items stay in All
					my items.
				{/if}
			</p>
			<div class="archive-actions">
				<a href="/lists/new?from={data.list.id}" class="btn btn-outline">Start a new list from this</a>
				<button class="btn btn-outline" disabled={busy}>{data.list.archived ? 'Unarchive' : 'Archive list'}</button>
			</div>
		</form>
	{/if}

	{#if archivedItem && form?.restoredItem !== archivedItem}
		<form method="POST" action="?/restoreItem" class="archive-note" use:enhance={busyEnhance} in:slide>
			<input type="hidden" name="itemId" value={archivedItem} />
			<Icon name="archive" size={18} />
			<p>Item archived. It's hidden everywhere, and you can restore it from All my items.</p>
			<button class="btn btn-outline" disabled={busy}>Undo</button>
		</form>
	{/if}

	<div class="with-aside">
		<Sheet tape margin={50} padding="18px 28px 20px 72px" class="main-col list-sheet">
			{#if !data.isOwner}
				<p class="banner"><Icon name="lock" size={16} />{firstName} can't see what you reserve or buy.</p>
			{/if}

			{#if data.list.description}<p class="write description">{data.list.description}</p>{/if}

			<div class="rows">
				{#each rows as item (item.id)}
					<div
						class="drag-wrap"
						animate:flip
						in:slide
						out:slide
						class:dragging={dragId === item.id}
						draggable={mode === 'owner' && armed === item.id}
						role="listitem"
						ondragstart={(e) => {
							dragId = item.id;
							e.dataTransfer?.setData('text/plain', item.id);
						}}
						ondragover={(e) => {
							if (!dragId) return;
							e.preventDefault();
							moveTo(dragId, item.id, e);
						}}
						ondragend={() => {
							if (dragId) saveOrder();
							dragId = null;
							armed = null;
						}}
					>
						<ItemRow
							{item}
							listId={data.list.id}
							{mode}
							signedIn={!!data.user?.name}
							ownerName={firstName}
							onSignIn={needsSignIn ? (c) => signInDialog?.open(c) : undefined}
							claimError={form?.claimError?.itemId === item.id ? form.claimError.message : null}
							occasions={openOccasions}
							{defaultOccasion}
							occasionNames={data.occasionNames}
							coGivers={data.coGivers}
						>
							{#snippet dragHandle()}
								{#if mode === 'owner' && rows.length > 1}
									<button
										type="button"
										class="handle"
										id="handle-{item.id}"
										aria-label="Move {item.title} (use arrow keys)"
										onpointerdown={() => (armed = item.id)}
										onpointerup={() => (armed = null)}
										onkeydown={(e) => onHandleKey(e, item.id)}
									>
										<svg width="14" height="20" viewBox="0 0 14 20" fill="currentColor" aria-hidden="true"
											><circle cx="4" cy="4" r="1.6" /><circle cx="10" cy="4" r="1.6" /><circle cx="4" cy="10" r="1.6" /><circle
												cx="10"
												cy="10"
												r="1.6"
											/><circle cx="4" cy="16" r="1.6" /><circle cx="10" cy="16" r="1.6" /></svg
										>
									</button>
								{/if}
							{/snippet}
						</ItemRow>
					</div>
				{:else}
					<p class="empty">
						{#if data.isOwner}
							Nothing here yet. Paste a shop link or write an item below.
						{:else}
							{firstName} hasn't added any items yet.
						{/if}
					</p>
				{/each}
			</div>

			{#if !data.isOwner && !isSanta && data.user}
				<section class="extras" aria-labelledby="extras-title">
					<h2 id="extras-title" class="label">Not on the list</h2>
					<p class="copy">
						Have an idea for {firstName}, or got something that isn't here? Add it so other guests can see. Anyone can get an idea, and {firstName} won't see any of it.
					</p>
					{#each data.extras as x (x.id)}
						<div in:slide out:slide>
							<ExtraRow
								{x}
								occasions={openOccasions}
								{defaultOccasion}
								occasionNames={data.occasionNames}
								coGivers={data.coGivers}
								ownerName={firstName}
								error={form?.extraId === x.id ? form.extraError : null}
							/>
						</div>
					{/each}
					<form method="POST" action="?/addExtra" class="extra-add" use:enhance={busyEnhance}>
						<Icon name="plus" size={18} />
						<label for="extra-title" class="sr-only">An idea for {firstName}, or something you got that isn't on the list</label>
						<input
							id="extra-title"
							name="title"
							class="line-input dashed"
							maxlength="200"
							autocomplete="off"
							placeholder="An idea, or something you got {firstName}…"
							required
						/>
						<label for="extra-price" class="sr-only">Price (optional, only you can see it)</label>
						<input
							id="extra-price"
							name="price"
							class="line-input dashed extra-price"
							inputmode="decimal"
							autocomplete="off"
							placeholder="Price"
							title="Optional. Only you can see this, and it counts on Presents I'm giving."
						/>
						{#if openOccasions.length > 1}
							<label for="extra-occ" class="sr-only">If you got it, which occasion is it for?</label>
							<select id="extra-occ" name="occasionId" class="line-input select occ">
								{#each openOccasions as o (o.id)}<option value={o.id} selected={o.id === defaultOccasion}>for {o.name}</option>{/each}
							</select>
						{/if}
						<button class="btn btn-outline" name="as" value="idea" disabled={busy}>Add idea</button>
						<button class="btn btn-dark" name="as" value="got" disabled={busy}>I got this</button>
					</form>
					{#if form?.extraError && !form?.extraId}<p class="field-error" role="alert">{form.extraError}</p>{/if}
				</section>
			{/if}

			{#if data.isOwner}
				{#if form?.found}
					<div class="panel" in:slide>
						<p class="hand panel-title">Found it</p>
						<p class="write found-name">{form.found.title}{form.found.price ? ` · ${form.found.price}` : ''}</p>
						{#if form.found.images.length}
							<form method="POST" action="?/importImages" use:enhance={busyEnhance}>
								<input type="hidden" name="itemId" value={form.found.itemId} />
								<input type="hidden" name="linkId" value={form.found.linkId} />
								<p class="label">Choose pictures to keep</p>
								<div class="candidates">
									{#each form.found.images as src (src)}
										<label class="candidate" class:on={picked.includes(src)}>
											<input type="checkbox" name="image" value={src} bind:group={picked} class="sr-only" />
											<img {src} alt="" referrerpolicy="no-referrer" loading="lazy" />
											<span class="tick"><Checkbox checked={picked.includes(src)} size={22} /></span>
										</label>
									{/each}
								</div>
								<div class="panel-actions">
									<button class="btn btn-primary" disabled={busy || !picked.length}
										>Save {plural(picked.length, 'picture')}</button
									>
									<a href="/items/{form.found.itemId}?list={data.list.id}" class="btn btn-text">Edit details</a>
								</div>
							</form>
						{:else}
							<div class="panel-actions">
								<a href="/items/{form.found.itemId}?list={data.list.id}" class="btn btn-outline">Edit details</a>
							</div>
						{/if}
					</div>
				{:else if form?.imported !== undefined}
					<p class="meta ok" role="status">
						{form.imported === form.wanted
							? `Saved ${plural(form.imported, 'picture')}.`
							: `Saved ${form.imported} of ${form.wanted} pictures — the shop wouldn't let us copy the rest.`}
					</p>
				{/if}

				{#if form?.manualUrl !== undefined && form?.manualUrl !== null}
					<form method="POST" action="?/addManual" class="panel" use:enhance={busyEnhance} in:slide>
						<p class="hand panel-title">Add the details</p>
						<p class="copy">We couldn't read that page, so fill in what you know. The link is saved with it.</p>
						<input type="hidden" name="url" value={form.manualUrl} />
						<div class="field">
							<label for="m-title">Name</label>
							<input id="m-title" name="title" class="line-input" required maxlength="200" />
						</div>
						<div class="price-row">
							<div class="field grow">
								<label for="m-price">Price <span class="opt">(optional)</span></label>
								<input id="m-price" name="price" class="line-input" inputmode="decimal" placeholder="24.99" />
							</div>
							<div class="field">
								<label for="m-cur">Currency</label>
								<select id="m-cur" name="currency" class="line-input select">
									{#each CURRENCIES as c (c)}<option value={c} selected={c === (data.user?.currency ?? 'GBP')}>{c}</option>{/each}
								</select>
							</div>
						</div>
						{#if form.manualError}<p class="field-error" role="alert">{form.manualError}</p>{/if}
						<div class="panel-actions"><button class="btn btn-dark" disabled={busy}>Add item</button></div>
					</form>
				{/if}

				<form method="POST" action="?/addWish" class="add-line" use:enhance={addEnhance}>
						<Icon name="plus" size={24} strokeWidth={2} />
						<label for="newwish" class="sr-only">Add an item</label>
						<input
							id="newwish"
							bind:this={addInput}
							name="wish"
							class="line-input dashed add-input"
							placeholder="Paste a shop link, write an item, or paste a whole list…"
							autocomplete="off"
							onpaste={onAddPaste}
							maxlength="2048"
						/>
						<button class="btn btn-dark btn-md" disabled={busy}>{busy ? 'Adding…' : 'Add'}</button>
					</form>
				{#if form?.addError}<p class="field-error" role="alert">{form.addError}</p>{/if}

				<PasteList target={data.list.title} trigger={false} bind:open={pasteOpen} bind:text={pasteText} />

				{#if data.owned?.library.length}
					<details class="existing">
						<summary class="btn btn-text">Add from your other items ({data.owned.library.length})</summary>
						<form method="POST" action="?/addExisting" use:enhance={busyEnhance}>
							<div class="lib">
								{#each data.owned.library as it (it.id)}
									<label class="lib-row">
										<input type="checkbox" name="itemId" value={it.id} />
										<span class="write">{it.title}</span>
										<span class="meta">{formatPrice(it.price, it.currency) ?? ''}</span>
									</label>
								{/each}
							</div>
							<button class="btn btn-dark" disabled={busy}>Add to this list</button>
						</form>
					</details>
				{/if}
			{/if}
		</Sheet>

		<aside>
			{#if data.isOwner && data.owned}
				{#if !isSanta}
					<SharePanel
						visibility={data.list.visibility}
						shareToken={data.owned.shareToken}
						shares={data.owned.shares}
						sharedGroups={data.owned.sharedGroups}
						viewers={data.owned.viewers}
						ownerUsername={data.owner.username}
						shareError={form?.shareError}
						groups={data.owned.groups}
						sharedGroup={form?.sharedGroup ?? null}
					/>
				{:else}
					<Sheet margin={false} padding="24px">
						<h2 class="hand h2">Secret Santa list</h2>
						<p class="copy">Only whoever draws your name will see this list.{data.santa?.limit ? ` Items with a price need to be ${data.santa.limit} or less.` : ''}</p>
					</Sheet>
				{/if}


				{#if !isSanta}
					<Sheet margin={false} padding="20px 24px">
						<h2 class="hand h2">Occasions</h2>
						<p class="copy">
							One list for a birthday and Christmas? Add both. Friends say which one each present is for, and you open them
							one at a time, so your birthday doesn't spoil Christmas.
						</p>
						{#each data.occasions as o (o.id)}
							{#if editingOcc === o.id}
								<form method="POST" action="?/updateOccasion" class="occ-add occ-edit" use:enhance={editOccEnhance} in:slide>
									<input type="hidden" name="occasionId" value={o.id} />
									<div class="field grow">
										<label for="occ-name-{o.id}">Occasion</label>
										<input id="occ-name-{o.id}" name="name" class="line-input" maxlength="80" value={o.name} required autocomplete="off" />
									</div>
									<div class="field">
										<label for="occ-date-{o.id}">Date</label>
										<input id="occ-date-{o.id}" name="date" type="date" class="line-input date" value={o.date} required />
									</div>
									<button class="btn btn-dark" disabled={busy}>Save</button>
									<button type="button" class="btn btn-text" onclick={() => (editingOcc = null)}>Cancel</button>
								</form>
							{:else}
							<div class="occasion" in:slide out:slide>
								<span class="occ-name"><strong>{o.name}</strong><span class="meta">{formatDate(o.date)}</span></span>
								<button type="button" class="btn btn-icon" aria-label="Edit {o.name}" disabled={busy} onclick={() => (editingOcc = o.id)}
									><Icon name="edit" size={16} /></button
								>
								{#if o.opened}
									<span class="meta">opened</span>
								{:else}
									<form method="POST" action="?/openOccasion" use:enhance={confirmOpen(o.name)}>
										<input type="hidden" name="occasionId" value={o.id} />
										<button class="btn btn-text" disabled={busy || !app.ready}>Opened them</button>
									</form>
								{/if}
								<form method="POST" action="?/removeOccasion" use:enhance={confirmRemoveOcc(o.name)}>
									<input type="hidden" name="occasionId" value={o.id} />
									<button class="btn btn-icon" aria-label="Remove {o.name}" disabled={busy || !app.ready}><Icon name="trash" size={16} /></button>
								</form>
							</div>
							{/if}
						{/each}
						<form method="POST" action="?/addOccasion" class="occ-add" use:enhance={busyEnhance}>
							<div class="field grow">
								<label for="occ-name">Occasion</label>
								<input id="occ-name" name="name" class="line-input" maxlength="80" placeholder="Birthday" required autocomplete="off" />
							</div>
							<div class="field">
								<label for="occ-date">Date</label>
								<input id="occ-date" name="date" type="date" class="line-input date" required />
							</div>
							<button class="btn btn-dark" disabled={busy}>Add occasion</button>
						</form>
						{#if form?.occasionError}<p class="field-error" role="alert">{form.occasionError}</p>{/if}
					</Sheet>
				{/if}
				<Sheet margin={false} padding="8px 24px">
					<div class="setting">
						<span>Event date</span><strong
							>{data.occasions.length ? plural(data.occasions.length, 'occasion') : (formatDate(data.list.eventDate) ?? 'None')}</strong
						>
					</div>
					<div class="setting">
						<span>Who can see it</span><strong
							>{isSanta ? 'Your Secret Santa' : data.list.visibility === 'public' ? 'Anyone (public)' : 'People you share with'}</strong
						>
					</div>
					<div class="setting">
						<span>Most wanted</span><strong class="star"><Icon name="star" size={14} />{plural(mostWanted, 'item')}</strong>
					</div>
					<div class="setting last">
						<button class="btn btn-text edit-btn" onclick={() => (settingsOpen = !settingsOpen)} aria-expanded={settingsOpen}
							>{settingsOpen ? 'Close settings' : 'Edit list'}</button
						>
					</div>
					{#if settingsOpen}
						<div transition:slide>
						<form method="POST" action="?/settings" class="settings" use:enhance={busyEnhance}>
							<ListSettingsFields values={data.list} hasUsername={data.owned.hasUsername} datesFromOccasions={data.occasions.length > 0} />
							{#if form?.settingsError}<p class="field-error" role="alert">{form.settingsError}</p>{/if}
							<button class="btn btn-dark" disabled={busy}>Save changes</button>
						</form>
						{#if !isSanta && !data.list.archived && !data.list.isPast}
							<form method="POST" action="?/archive" class="danger" use:enhance={busyEnhance}>
								<button class="btn btn-text" disabled={busy}>Archive this list</button>
							</form>
							<a href="/lists/new?from={data.list.id}" class="btn btn-text">Start a new list from this</a>
						{/if}
						{#if !isSanta}
							<form
								method="POST"
								action="?/deleteList"
								class="danger"
								onsubmit={confirmSubmit(() => `Delete "${data.list.title}"? Your items stay in All my items.`, { yes: 'Delete' })}
							>
								<button class="btn btn-text" disabled={!app.ready}>Delete this list</button>
							</form>
						{/if}
						</div>
					{/if}
				</Sheet>

				<a href="/gifts" class="aside-link write"><Icon name="tick" size={20} />Opened your presents? Mark who they were from</a>
				{#if !data.hasAbout}
					<a href="/account#about" class="aside-link write"><Icon name="edit" size={20} />Add your sizes and favourites to help friends choose</a>
				{/if}
			{:else}
				{#if data.about}<AboutCard about={data.about} name={firstName} />{/if}
				<Sheet margin={false} padding="24px">
					<h2 class="hand h2">How this works</h2>
					<p class="copy">
						Tap <strong>I'll get it</strong> to reserve a gift so nobody else buys it, then mark it as bought. {firstName} never sees
						what's been reserved.{isSanta ? '' : ` Got something that isn't on the list, or have an idea? Add it under Not on the list.`}
					</p>
					{#if !data.user?.name}
						<a
							href="/signin?next=/lists/{data.list.id}"
							class="btn btn-primary btn-md signin"
							onclick={(e) => {
								e.preventDefault();
								signInDialog?.open();
							}}>Log in to reserve gifts</a
						>
					{/if}
				</Sheet>
			{/if}
		</aside>
	</div>
	{#if needsSignIn}<SignInDialog bind:this={signInDialog} signedIn={!!data.user} ownerFirstName={firstName} />{/if}
</main>

<style>
	.page {
		padding-top: 32px;
		padding-bottom: 80px;
		display: flex;
		flex-direction: column;
		gap: 28px;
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
	.title-row {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		justify-content: space-between;
		gap: 20px;
	}
	h1 {
		margin: 0;
		font-size: 68px;
		line-height: 0.95;
		overflow-wrap: anywhere;
	}
	.archive-note {
		margin: 20px 0 0;
		padding: 14px 18px;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 14px;
		background: var(--gold-soft);
		border-radius: 4px;
		color: var(--ink);
	}
	.calendar-link {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		margin-left: 10px;
		color: inherit;
		white-space: nowrap;
	}
	.archive-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.archive-note p {
		flex: 1 1 260px;
		margin: 0;
		font-size: 15px;
		line-height: 1.5;
	}
	.sub {
		margin: 10px 0 0;
		font-size: 15px;
		color: var(--ink2);
	}
	.owner-link {
		color: var(--ink);
		font-weight: 600;
	}
	.banner {
		margin: 8px 0 6px;
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 14px;
		color: var(--ink2);
	}
	.description {
		margin: 8px 0 4px;
		font-size: 20px;
		color: var(--ink2);
		white-space: pre-line;
	}
	.empty {
		margin: 0;
		padding: 24px 0;
		font-size: 15px;
		color: var(--ink2);
		border-bottom: 1px solid var(--rule);
	}
	.drag-wrap.dragging {
		opacity: 0.5;
	}
	.drag-wrap.dragging :global(.row) {
		background: var(--gold-soft);
	}
	.drag-wrap :global(.row) {
		position: relative;
	}
	.handle {
		position: absolute;
		left: -63px; /* centred in the 50px margin: 25 − 72 padding − 16 half-width */
		top: 50%;
		transform: translateY(-50%);
		width: 32px;
		height: 44px;
		border: 0;
		background: transparent;
		color: var(--line);
		cursor: grab;
		display: flex;
		align-items: center;
		justify-content: center;
		touch-action: none;
	}
	.handle:hover,
	.handle:focus-visible {
		color: var(--ink2);
	}
	/* Only show the handle when its row is hovered (or it has keyboard focus / is mid-drag).
	   Touch screens can't hover, so they always show it. */
	@media (hover: hover) {
		.handle {
			opacity: 0;
			transition: opacity 0.15s;
		}
		.drag-wrap:hover .handle,
		.drag-wrap.dragging .handle,
		.handle:focus-visible {
			opacity: 1;
		}
	}
	.add-line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px 16px;
		padding: 18px 0 6px;
		color: var(--ink2);
	}
	.add-input {
		flex: 1 1 260px;
		min-width: 0;
	}
	.panel {
		margin: 18px 0 4px;
		padding: 20px 22px;
		background: var(--gold-soft);
		transform: rotate(-0.4deg);
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.panel-title {
		margin: 0;
		font-size: 34px;
	}
	.found-name {
		margin: -6px 0 0;
		font-size: 22px;
	}
	.copy {
		margin: 0;
		font-size: 14px;
		line-height: 1.5;
		color: var(--ink2);
	}
	.candidates {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
		gap: 10px;
		margin: 8px 0 4px;
	}
	.candidate {
		position: relative;
		aspect-ratio: 1;
		border-radius: 4px;
		overflow: hidden;
		background: var(--paper);
		cursor: pointer;
		outline: 2px solid transparent;
	}
	.candidate.on {
		outline-color: var(--gold);
	}
	.candidate:has(:focus-visible) {
		outline: 2px solid var(--gold);
		outline-offset: 2px;
	}
	.candidate img {
		width: 100%;
		height: 100%;
		object-fit: contain;
	}
	.tick {
		position: absolute;
		left: 6px;
		top: 6px;
		background: var(--paper);
		border-radius: 3px;
		display: flex;
	}
	.panel-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.price-row {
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
	.opt {
		font-weight: 400;
		color: var(--muted);
	}
	.ok {
		margin: 12px 0 0;
	}
	.existing {
		margin-top: 8px;
	}
	.existing summary {
		list-style: none;
		padding-left: 0;
		cursor: pointer;
	}
	.existing summary::-webkit-details-marker {
		display: none;
	}
	.existing form {
		display: flex;
		flex-direction: column;
		gap: 12px;
		align-items: flex-start;
	}
	.lib {
		width: 100%;
		max-height: 320px;
		overflow: auto;
	}
	.lib-row {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		border-bottom: 1px solid var(--rule);
		cursor: pointer;
	}
	.lib-row input {
		width: 18px;
		height: 18px;
		accent-color: var(--gold);
	}
	.lib-row .write {
		flex: 1;
		font-size: 20px;
	}
	aside .h2 {
		margin: 0 0 12px;
		font-size: 32px;
	}
	.setting {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
		padding: 14px 0;
		border-bottom: 1px solid var(--rule);
		font-size: 14px;
	}
	.setting span {
		color: var(--ink2);
		white-space: nowrap;
	}
	.setting strong {
		text-align: right;
	}
	.setting.last {
		border-bottom: 0;
		padding: 6px 0;
	}
	.star {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.edit-btn {
		margin-left: -8px;
	}
	.settings {
		display: flex;
		flex-direction: column;
		gap: 18px;
		padding: 8px 0 16px;
		align-items: flex-start;
	}
	.settings :global(.field) {
		width: 100%;
	}
	.danger {
		padding-bottom: 12px;
	}
	.danger .btn {
		margin-left: -8px;
	}
	.aside-link {
		display: flex;
		align-items: center;
		gap: 10px;
		color: var(--ink2);
		text-decoration: none;
		font-size: 20px;
		padding: 4px;
	}
	.signin {
		margin-top: 16px;
	}
	.extras {
		margin-top: 22px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.extras .label {
		margin: 0;
	}
	.occasion form {
		display: contents;
	}
	.extra-add {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		color: var(--ink2);
		padding-top: 6px;
	}
	.extra-add input[name='title'] {
		flex: 1 1 200px;
		min-width: 0;
		height: 40px;
		font-size: 19px;
	}
	.extra-price {
		width: 6.5em;
		height: 40px;
		font-size: 17px;
	}
	.occ {
		height: 40px;
		font-size: 15px;
		max-width: 170px;
	}
	.occasion {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 8px;
		padding: 8px 0;
		border-bottom: 1px solid var(--rule);
		font-size: 15px;
	}
	.occ-name {
		flex: 1 1 90px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		overflow-wrap: break-word;
	}
	.occ-add {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 12px;
		padding-top: 14px;
	}
	.occ-add .grow {
		flex: 1 1 120px;
		min-width: 0;
	}
	.occ-add input {
		font-size: 16px;
	}
	.occ-edit {
		padding: 8px 0 12px;
		border-bottom: 1px solid var(--rule);
	}

	@media (max-width: 600px) {
		h1 {
			font-size: 54px;
		}
		.page :global(.list-sheet) {
			padding: 14px 16px 16px 40px !important;
		}
		.page :global(.list-sheet > .margin) {
			left: 24px !important;
		}
		.handle {
			left: -42px; /* centred in the 24px margin: 12 − 40 padding − 14 half-width */
			width: 28px;
		}
	}
</style>
