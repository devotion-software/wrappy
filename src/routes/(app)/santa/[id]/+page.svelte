<script lang="ts">
	import { app } from '#lib/ready.svelte';
	import { enhance } from '$app/forms';
	import { askFirst, confirmSubmit } from '#lib/confirm.svelte';
	import { page } from '$app/state';
	import Sheet from '#lib/components/ui/Sheet.svelte';
	import StickyNote from '#lib/components/ui/StickyNote.svelte';
	import Checkbox from '#lib/components/ui/Checkbox.svelte';
	import Icon from '#lib/components/ui/Icon.svelte';
	import SantaFields from '#lib/components/SantaFields.svelte';
	import SantaThread from '#lib/components/SantaThread.svelte';
	import SantaAddressField from '#lib/components/SantaAddressField.svelte';
	import AboutCard from '#lib/components/AboutCard.svelte';
	import { formatDate, formatPrice, listNames, plural, tiltFor } from '#lib/format';
	import { pop } from '#lib/motion';

	let { data, form } = $props();
	const s = $derived(data.santa);
	const drawn = $derived(s.status === 'drawn');
	const joinLink = $derived(data.organiser ? `${page.url.origin}/santa/join/${data.organiser.joinToken}` : '');
	const onCount = $derived(data.wishes.filter((w) => w.onList).length);

	let copied = $state(false);
	async function copy() {
		try {
			await navigator.clipboard.writeText(joinLink);
			copied = true;
			setTimeout(() => (copied = false), 1800);
		} catch {
			/* field stays selectable */
		}
	}
	let editing = $state(false);
	let changingAddress = $state(false);
	const needsAddress = $derived(!!(s.requireAddress && data.me && !data.me.address));
	const missingNames = $derived(
		data.organiser ? data.members.filter((m) => data.organiser!.missingAddress.includes(m.id)).map((m) => m.name) : []
	);
	const addressEnhance = () => {
		busy = true;
		return async ({ result, update }: { result: { type: string }; update: (o?: { reset?: boolean }) => Promise<void> }) => {
			await update({ reset: false });
			if (result.type === 'success') changingAddress = false;
			busy = false;
		};
	};
	let busy = $state(false);
	let wishDialog = $state<HTMLDialogElement>();
	let inviteFriend = $state('');
	let addFriend = $state('');
	let addressFor = $state<string | null>(null);
	type Done = { result: { type: string }; update: (o?: { reset?: boolean }) => Promise<void> };
	// Clear the form once it worked; keep what was typed when it didn't.
	const resetEnhance = () => {
		busy = true;
		return async ({ result, update }: Done) => {
			await update({ reset: result.type === 'success' });
			if (result.type === 'success') {
				inviteFriend = '';
				addFriend = '';
			}
			busy = false;
		};
	};
	const memberAddressEnhance = () => {
		busy = true;
		return async ({ result, update }: Done) => {
			await update({ reset: false });
			if (result.type === 'success') addressFor = null;
			busy = false;
		};
	};
	const busyEnhance = () => {
		busy = true;
		return async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
			await update({ reset: false });
			busy = false;
		};
	};
</script>

<svelte:head><title>{s.name} — Secret Santa</title></svelte:head>

<main class="container page">
	<a href="/santa" class="back"><Icon name="arrow-left" size={16} strokeWidth={2} />Secret Santa</a>

	<div class="with-aside">
		<Sheet tape margin={50} padding="48px 40px 40px 76px" class="main-col invite">
			<p class="from">
				{data.isOwner
					? "You're organising"
					: data.isOrganiser
						? `You're helping ${data.organiserName} organise`
						: `${data.organiserName} invited you to`}
			</p>
			<h1 class="hand">{s.name}</h1>
			{#if s.description}<p class="write quote">"{s.description}"</p>{/if}

			<div class="facts">
				<div class="fact"><p class="fact-label">Budget</p><p class="write fact-value">{s.budget ?? 'Any'}</p></div>
				<div class="fact">
					<p class="fact-label">Names drawn</p>
					<p class="write fact-value">{drawn ? (formatDate(String(s.drawnAt).slice(0, 10)) ?? 'Yes') : 'Not yet'}</p>
				</div>
				<div class="fact">
					<p class="fact-label">Gift swap</p>
					<p class="write fact-value">{formatDate(s.exchangeDate) ?? 'To be decided'}</p>
					{#if s.exchangeDate}
						<a href="/santa/{s.id}/calendar.ics" class="calendar-link" download data-sveltekit-reload
							><Icon name="calendar" size={14} />Add to calendar</a
						>
					{/if}
				</div>
			</div>

			{#if data.recipient}
				<div class="note-wrap">
					<StickyNote tilt={-0.6} padding="24px 26px">
						<p class="hand big">
							You're buying for {#if data.recipient.username}<a href="/u/{data.recipient.username}" class="recipient-link"
									>{data.recipient.name}</a
								>{:else}{data.recipient.name}{/if}
						</p>
						<p class="copy">Only you can see this.{s.budget ? ` Keep it to ${s.budget}.` : ''}</p>
						{#if data.recipient.about}
							<AboutCard about={data.recipient.about} name={data.recipient.name.split(' ')[0]} plain />
						{/if}
						{#if s.requireAddress}
							<div class="address-block">
								<p class="fact-label">Send it to</p>
								{#if data.recipient.address}
									<p class="write address">{data.recipient.address}</p>
								{:else}
									<p class="copy">{data.recipient.name} hasn't added an address yet. Check back soon.</p>
								{/if}
							</div>
						{/if}
						{#if data.recipient.listId}
							<a href="/lists/{data.recipient.listId}" class="btn btn-dark btn-md"
								>See {data.recipient.name}'s list<Icon name="arrow-right" size={16} strokeWidth={2} /></a
							>
						{/if}
						<div class="gift-status">
							<form method="POST" action="?/giftSent" use:enhance={busyEnhance}>
								<input type="hidden" name="on" value={data.recipient.giftSent ? '0' : '1'} />
								<button class="wish" disabled={busy} aria-pressed={data.recipient.giftSent}>
									<Checkbox checked={data.recipient.giftSent} size={22} tilt={-2} />
									<span class="write">I've sent it</span>
								</button>
							</form>
							{#if data.recipient.giftReceived}
								<p class="copy received"><Icon name="tick" size={16} strokeWidth={2.4} />{data.recipient.name.split(' ')[0]} says it's arrived.</p>
							{:else if data.recipient.giftSent}
								<p class="meta">{data.recipient.name.split(' ')[0]} can tick it off when it arrives.</p>
							{/if}
						</div>
					</StickyNote>
				</div>
			{/if}

			{#if data.me}
				<div class="note-wrap">
					<StickyNote tilt={drawn ? 0.5 : -0.5} padding="24px 26px">
						<p class="hand big">{drawn ? 'Your Santa list' : "You're in!"}</p>
						{#if s.requireAddress}
							<div class="address-block">
								{#if data.me.address && !changingAddress}
									<p class="fact-label">Your Santa will post to</p>
									<p class="write address">{data.me.address}</p>
									<button class="btn btn-text small" onclick={() => (changingAddress = true)}>Change address</button>
								{:else}
									{#if needsAddress}<p class="copy">This Secret Santa needs your postal address before names can be drawn.</p>{/if}
									<form method="POST" action="?/saveAddress" class="address-form" use:enhance={addressEnhance}>
										<SantaAddressField value={data.me.address ?? data.me.suggestedAddress} />
										{#if form?.addressError}<p class="field-error" role="alert">{form.addressError}</p>{/if}
										<div class="note-actions">
											<button class="btn btn-dark" disabled={busy}>Save address</button>
											{#if data.me.address}<button type="button" class="btn btn-text" onclick={() => (changingAddress = false)}>Cancel</button>{/if}
										</div>
									</form>
								{/if}
								{#if form?.addressSaved}<p class="sr-only" role="status">Address saved</p>{/if}
							</div>
						{/if}
						<!-- Only once the Santa says it's sent; still shown if it was ticked and the Santa later unticked sent, so it can be undone. -->
						{#if data.me.gift && (data.me.gift.sent || data.me.gift.received)}
							<div class="gift-status">
								{#if data.me.gift.sent && !data.me.gift.received}<p class="copy">Your Santa says your present is on its way.</p>{/if}
								<form method="POST" action="?/giftReceived" use:enhance={busyEnhance}>
									<input type="hidden" name="on" value={data.me.gift.received ? '0' : '1'} />
									<button class="wish" disabled={busy} aria-pressed={data.me.gift.received}>
										<Checkbox checked={data.me.gift.received} size={22} tilt={1.5} />
										<span class="write">I've got my present</span>
									</button>
								</form>
								<p class="meta">Your Santa sees this, so they know it arrived.</p>
							</div>
						{/if}
						<p class="copy">
							{#if !data.wishes.length}
								Add some items, then choose which ones your Santa should see.
							{:else if onCount}
								Your Santa {drawn ? 'can see' : 'will see'} {plural(onCount, 'item', 'items')} from your list.
							{:else}
								You haven't chosen anything for your Santa to see yet.
							{/if}
						</p>
						<div class="note-actions">
							<button type="button" class="btn btn-dark" disabled={!app.ready} onclick={() => wishDialog?.showModal()}
								>Choose what your Santa sees</button
							>
							{#if !drawn}
								<form
									method="POST"
									action="?/leave"
									onsubmit={confirmSubmit('Leave this Secret Santa?', { yes: 'Leave' })}
								>
									<button class="btn btn-text" disabled={!app.ready}>Leave the exchange</button>
								</form>
							{/if}
						</div>
					</StickyNote>
				</div>
			{:else if !drawn}
				<form method="POST" action="?/join" class="join" use:enhance={busyEnhance}>
					<button class="btn btn-primary btn-lg" disabled={busy}>Count me in</button>
					<span class="meta">You're organising but not taking part yet.</span>
				</form>
			{/if}

			{#if data.isOrganiser}
				<div class="organiser">
					{#if !drawn}
						<form
							method="POST"
							action="?/draw"
							use:enhance={askFirst(
								() => `Draw names for ${plural(data.members.length, 'person', 'people')}? Everyone gets an email, and no one can join after this.`,
								{ yes: 'Draw names' },
								busyEnhance
							)}
						>
							<button class="btn btn-dark btn-lg" disabled={busy || data.members.length < 3 || missingNames.length > 0 || !app.ready}
								><Icon name="shuffle" strokeWidth={2} />Draw names</button
							>
						</form>
						{#if data.members.length < 3}<p class="meta">You need at least 3 people to draw names.</p>
						{:else if missingNames.length}<p class="meta">Still waiting for an address from {listNames(missingNames)}.</p>{/if}
						{#if form?.drawError}<p class="field-error" role="alert">{form.drawError}</p>{/if}
					{:else}
						<p class="meta">Names were drawn and everyone has been emailed their match.</p>
						<a href="/santa/{s.id}/open" class="btn btn-dark btn-lg"><Icon name="shuffle" strokeWidth={2} />Open presents</a>
						<p class="meta">Together on the day? Pick people at random to open theirs, one at a time.</p>
					{/if}
					<button class="btn btn-text" onclick={() => (editing = !editing)} aria-expanded={editing}>{editing ? 'Close' : 'Edit details'}</button>
				</div>
				{#if editing}
					<form method="POST" action="?/update" class="edit" use:enhance={busyEnhance}>
						<SantaFields values={{ ...s, priceLimit: s.priceLimit }} />
						{#if drawn}<p class="meta">The budget can't change after names are drawn.</p>{/if}
						{#if form?.settingsError}<p class="field-error" role="alert">{form.settingsError}</p>{/if}
						<div class="note-actions">
							<button class="btn btn-dark" disabled={busy}>Save</button>
						</div>
					</form>
					{#if data.isOwner}
						<form
							method="POST"
							action="?/deleteSanta"
							onsubmit={confirmSubmit(() => `Delete "${s.name}" for everyone? Their items stay in their own lists.`, { yes: 'Delete' })}
						>
							<button class="btn btn-text" disabled={!app.ready}>Delete this Secret Santa</button>
						</form>
					{/if}
				{/if}
			{/if}
		</Sheet>

		<aside>
			{#if data.threads.toRecipient || data.threads.toSanta}
				<Sheet margin={false} padding="24px">
					<h2 class="hand h2" id="messages">Messages</h2>
					<p class="copy">Ask a question or drop a hint. Your Santa's name is never shown.</p>
					<div class="threads">
						{#if data.threads.toRecipient && data.recipient}
							<SantaThread
								title="To {data.recipient.name}"
								intro="Not sure of a size or colour? Ask {data.recipient.name}. They'll see it's from their Secret Santa, not from you."
								themLabel={data.recipient.name}
								messages={data.threads.toRecipient}
								to="recipient"
								placeholder="What size are you?"
								error={form?.messageError?.to === 'recipient' ? form.messageError.message : null}
							/>
						{/if}
						{#if data.threads.toSanta}
							<SantaThread
								title="Your Secret Santa"
								intro="Whoever drew you can message you here, and you can reply or drop a hint. You won't find out who they are."
								themLabel="Your Santa"
								messages={data.threads.toSanta}
								to="santa"
								placeholder="A hint for your Santa…"
								error={form?.messageError?.to === 'santa' ? form.messageError.message : null}
							/>
						{/if}
					</div>
				</Sheet>
			{/if}

			{#if data.organiser && !drawn}
				<Sheet margin={false} padding="24px">
					<h2 class="hand h2">Invite people</h2>
					<p class="copy">Send this link. People log in or sign up, then join.</p>
					<div class="link-row">
						<label for="joinlink" class="sr-only">Join link</label>
						<input id="joinlink" readonly value={joinLink} onfocus={(e) => e.currentTarget.select()} />
						<button type="button" class="btn btn-primary btn-md" onclick={copy}
							>{#key copied}<span class="copy-label" in:pop>{#if copied}<Icon name="tick" size={16} strokeWidth={2.4} />Copied{:else}Copy{/if}</span>{/key}</button
						>
					</div>

					<form method="POST" action="?/invite" class="invite-form" use:enhance={resetEnhance}>
						<p class="copy">Or we'll email them the link{data.organiser.friends.length ? ', or pick a friend' : ''}.</p>
						{#if data.organiser.friends.length}
							<label for="invite-friend" class="label">Friend</label>
							<select id="invite-friend" name="friendId" class="line-input select" bind:value={inviteFriend}>
								<option value="">Someone else, by email…</option>
								{#each data.organiser.friends as f (f.id)}<option value={f.id}>{f.name}</option>{/each}
							</select>
						{/if}
						{#if !inviteFriend}
							<label for="invite-email" class="label">Email</label>
							<input id="invite-email" name="email" type="email" class="line-input" required autocomplete="off" placeholder="sam@example.com" value={form && 'inviteEmail' in form ? form.inviteEmail : ''} />
						{/if}
						<button class="btn btn-dark" disabled={busy}><Icon name="mail" size={16} />Send invite</button>
						{#if form?.inviteError}<p class="field-error" role="alert">{form.inviteError}</p>{/if}
						{#if form?.invited}<p class="meta" role="status">Invite sent to {form.invited}.</p>{/if}
					</form>

					{#if data.organiser.invites.length}
						<div class="invited">
							<p class="fact-label">Invited, not joined yet</p>
							{#each data.organiser.invites as inv (inv.id)}
								<div class="excl">
									<span class="write invitee">{inv.label}</span>
									<form method="POST" action="?/cancelInvite" use:enhance={busyEnhance}>
										<input type="hidden" name="inviteId" value={inv.id} />
										<button class="btn btn-text small" aria-label="Cancel invite for {inv.label}">Cancel</button>
									</form>
								</div>
							{/each}
						</div>
					{/if}
				</Sheet>

				<Sheet margin={false} padding="24px">
					<h2 class="hand h2">Add someone yourself</h2>
					<p class="copy">
						Put someone straight in{s.requireAddress ? ' and fill in their address' : ''}. If they're not on Wrappy, we'll make them an account and email them to say they've been added.
					</p>
					<form method="POST" action="?/addPerson" class="invite-form" use:enhance={resetEnhance}>
						{#if data.organiser.friends.length}
							<label for="add-friend" class="label">Friend</label>
							<select id="add-friend" name="friendId" class="line-input select" bind:value={addFriend}>
								<option value="">Someone else…</option>
								{#each data.organiser.friends as f (f.id)}<option value={f.id}>{f.name}</option>{/each}
							</select>
						{/if}
						{#if !addFriend}
							<label for="add-name" class="label">Name</label>
							<input id="add-name" name="name" class="line-input" required maxlength="60" autocomplete="off" placeholder="Grandma Jo" value={form?.add?.name ?? ''} />
							<label for="add-email" class="label">Email</label>
							<input id="add-email" name="email" type="email" class="line-input" required autocomplete="off" placeholder="jo@example.com" value={form?.add?.email ?? ''} />
						{/if}
						{#if s.requireAddress}
							<SantaAddressField
								id="add-address"
								label="Their address (optional)"
								required={false}
								autocomplete="off"
								value={form?.add?.address ?? ''}
								hint="Only whoever draws them sees it, and you. They can change it."
							/>
						{/if}
						<button class="btn btn-dark" disabled={busy}><Icon name="plus" size={16} />Add to {s.name}</button>
						{#if form?.addError}<p class="field-error" role="alert">{form.addError}</p>{/if}
						{#if form?.added}<p class="meta" role="status">{form.added} is in.</p>{/if}
					</form>
				</Sheet>
			{/if}

			<Sheet margin={false} padding="24px">
				<div class="head">
					<h2 class="hand h2">Who's playing</h2>
					<span class="meta">{plural(data.members.length, 'person', 'people')} in</span>
				</div>
				<div class="people">
					{#each data.members as m (m.id)}
						<div class="person">
							<Checkbox checked={m.joined} size={20} tilt={tiltFor(m.id)} />
							<span class="write">{m.name}</span>
							{#if m.role}<span class="role">{m.role}</span>{/if}
							{#if !m.joined}<span class="meta">added by the organiser, hasn't opened it yet</span>{/if}
							{#if data.isOrganiser && drawn}<span class="meta">{m.giftReceived ? 'present received' : m.giftSent ? 'present sent' : 'present not sent yet'}</span>{/if}
							{#if data.organiser?.missingAddress.includes(m.id)}<span class="meta">no address yet</span>{/if}
							{#if data.organiser && s.requireAddress && m.id !== data.user?.id && (data.organiser.missingAddress.includes(m.id) || data.organiser.typedAddresses[m.id])}
								<button
									class="btn btn-text small"
									aria-expanded={addressFor === m.id}
									onclick={() => (addressFor = addressFor === m.id ? null : m.id)}
									>{data.organiser.typedAddresses[m.id] ? 'Edit address' : 'Add address'}</button
								>
							{/if}
							{#if data.isOwner && m.role !== 'organiser'}
								<form method="POST" action="?/setAdmin" use:enhance={busyEnhance}>
									<input type="hidden" name="userId" value={m.id} />
									<input type="hidden" name="on" value={m.role === 'admin' ? '0' : '1'} />
									<button class="btn btn-text small" aria-label="{m.role === 'admin' ? 'Remove' : 'Make'} {m.name} {m.role === 'admin' ? 'as admin' : 'an admin'}" disabled={busy}
										>{m.role === 'admin' ? 'Remove admin' : 'Make admin'}</button
									>
								</form>
							{/if}
							{#if data.isOrganiser && !drawn && m.id !== data.user?.id && m.role !== 'organiser'}
								<form
									method="POST"
									action="?/removeMember"
									use:enhance={askFirst(`Remove ${m.name}?`, { yes: 'Remove' }, busyEnhance)}
								>
									<input type="hidden" name="userId" value={m.id} />
									<button class="btn btn-text small" aria-label="Remove {m.name}" disabled={!app.ready}>Remove</button>
								</form>
							{/if}
						</div>
						{#if addressFor === m.id && data.organiser}
							<form method="POST" action="?/setMemberAddress" class="member-address" use:enhance={memberAddressEnhance}>
								<input type="hidden" name="userId" value={m.id} />
								<SantaAddressField
									id="address-{m.id}"
									label="{m.name}'s address"
									autocomplete="off"
									value={data.organiser.typedAddresses[m.id] ?? ''}
									hint="Only whoever draws {m.name} sees it, and you. {m.name} can change it."
								/>
								{#if form?.memberAddressError?.userId === m.id}<p class="field-error" role="alert">{form.memberAddressError.message}</p>{/if}
								<div class="note-actions">
									<button class="btn btn-dark" disabled={busy}>Save address</button>
									<button type="button" class="btn btn-text" onclick={() => (addressFor = null)}>Cancel</button>
								</div>
							</form>
						{/if}
					{:else}
						<p class="meta">No one has joined yet.</p>
					{/each}
				</div>
			</Sheet>

			{#if data.organiser}
				<Sheet margin={false} padding="24px">
					<h2 class="hand h2">Keep apart</h2>
					<p class="copy">People who shouldn't draw each other, like couples.</p>
					{#each data.organiser.exclusions as e (e.a + e.b)}
						<div class="excl">
							<span class="write">{e.aName} & {e.bName}</span>
							{#if !drawn}
								<form method="POST" action="?/removeExclusion" use:enhance={busyEnhance}>
									<input type="hidden" name="a" value={e.a} />
									<input type="hidden" name="b" value={e.b} />
									<button class="btn btn-text small">Remove</button>
								</form>
							{/if}
						</div>
					{/each}
					{#if !drawn && data.members.length >= 2}
						<form method="POST" action="?/addExclusion" class="excl-form" use:enhance={busyEnhance}>
							<label class="sr-only" for="ex-a">First person</label>
							<select id="ex-a" name="a" class="line-input select">
								{#each data.members as m (m.id)}<option value={m.id}>{m.name}</option>{/each}
							</select>
							<span class="meta">&</span>
							<label class="sr-only" for="ex-b">Second person</label>
							<select id="ex-b" name="b" class="line-input select">
								{#each data.members as m, i (m.id)}<option value={m.id} selected={i === 1}>{m.name}</option>{/each}
							</select>
							<button class="btn btn-outline" disabled={busy}>Add</button>
						</form>
						{#if form?.exclusionError}<p class="field-error" role="alert">{form.exclusionError}</p>{/if}
					{/if}
				</Sheet>
			{/if}

			<div class="how">
				<h2 class="how-title">How it works</h2>
				<div class="step"><span class="hand num">1.</span><p>Join and add items to your wishlist</p></div>
				<div class="step"><span class="hand num">2.</span><p>The organiser draws names.</p></div>
				<div class="step"><span class="hand num">3.</span><p>You get an email with your match.</p></div>
			</div>
		</aside>
	</div>

	{#if data.me}
		<dialog
			bind:this={wishDialog}
			class="wish-dialog"
			aria-labelledby="wish-dialog-title"
			onclick={(e) => {
				if (e.target === wishDialog) wishDialog?.close();
			}}
		>
			<div class="box">
				<button type="button" class="btn btn-icon close" aria-label="Close" onclick={() => wishDialog?.close()}>×</button>
				<h2 id="wish-dialog-title" class="hand">Your Santa list</h2>
				<p class="copy">
					{#if !data.wishes.length}
						Add items to your wish list, then tick the ones your Santa should see.
					{:else}
						Tick the items your Santa should see{s.budget ? ` — up to ${s.budget} each` : ''}. {drawn
							? 'Your Santa can see this list now.'
							: "You'll find out who you're buying for when names are drawn."}
					{/if}
				</p>
				<div class="wishes">
					{#each data.wishes as w (w.id)}
						<form method="POST" action="?/toggleWish" use:enhance={busyEnhance}>
							<input type="hidden" name="itemId" value={w.id} />
							<input type="hidden" name="on" value={w.onList ? '0' : '1'} />
							<button class="wish" class:dim={!w.fits && !w.onList} disabled={busy || (!w.fits && !w.onList)} aria-pressed={w.onList}>
								<Checkbox checked={w.onList} size={22} tilt={tiltFor(w.id)} />
								<span class="write">{w.title}</span>
								<span class="meta"
									>{w.price === null
										? 'no price'
										: `${formatPrice(w.price, w.currency)}${!w.fits && !w.onList ? (w.currency !== s.currency ? ` · needs a ${s.currency} price` : ' · over budget') : ''}`}</span
								>
							</button>
						</form>
						{#if form?.wishError?.itemId === w.id}<p class="field-error">{form.wishError.message}</p>{/if}
					{/each}
				</div>
				<div class="note-actions">
					{#if data.me.listId}
						<a href="/items/new?list={data.me.listId}" class="btn btn-dark"><Icon name="plus" />New item</a>
						<a href="/lists/{data.me.listId}" class="btn btn-text">Open my Santa list ({onCount})</a>
					{/if}
					<button type="button" class="btn btn-text done" onclick={() => wishDialog?.close()}>Done</button>
				</div>
			</div>
		</dialog>
	{/if}
</main>

<style>
	.threads {
		display: flex;
		flex-direction: column;
		gap: 28px;
		margin-top: 16px;
	}
	.page {
		padding-top: 24px;
		padding-bottom: 96px;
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
	.from {
		margin: 0;
		font-size: 15px;
		color: var(--ink2);
	}
	h1 {
		margin: 6px 0 0;
		font-size: clamp(52px, 6vw, 78px);
		line-height: 0.95;
		overflow-wrap: anywhere;
	}
	.quote {
		margin: 14px 0 0;
		font-size: 22px;
		line-height: 1.4;
		color: var(--ink2);
		white-space: pre-line;
	}
	.facts {
		margin-top: 32px;
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
		gap: 0 32px;
	}
	.fact {
		padding: 14px 0;
		border-top: 1px solid var(--rule);
	}
	.fact-label {
		margin: 0;
		font-size: 13px;
		font-weight: 600;
		color: var(--muted);
	}
	.fact-value {
		margin: 4px 0 0;
		font-size: 24px;
	}
	.note-wrap {
		margin-top: 32px;
	}
	.big {
		margin: 0;
		font-size: 40px;
	}
	.recipient-link {
		color: inherit;
		text-decoration-thickness: 2px;
		text-underline-offset: 4px;
	}
	.copy {
		margin: 8px 0 16px;
		font-size: 15px;
		line-height: 1.5;
		color: var(--ink2);
	}
	.address-block {
		margin: 4px 0 16px;
		padding: 12px 0;
		border-top: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
	}
	.address-block .copy {
		margin: 0 0 8px;
	}
	.address {
		margin: 4px 0 0;
		font-size: 21px;
		line-height: 1.35;
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	.address-form {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.wish-dialog {
		padding: 0;
		border: none;
		border-radius: 8px;
		background: var(--paper);
		color: var(--ink);
		box-shadow: var(--shadow);
		width: min(640px, calc(100vw - 32px));
		max-width: none;
		max-height: calc(100dvh - 32px);
	}
	.wish-dialog::backdrop {
		background: rgba(0, 0, 0, 0.45);
	}
	.wish-dialog .box {
		position: relative;
		padding: 28px 28px 24px;
	}
	.wish-dialog .close {
		position: absolute;
		top: 10px;
		right: 10px;
		font-size: 26px;
		line-height: 1;
	}
	.wish-dialog h2 {
		margin: 0 36px 8px 0;
		font-size: 40px;
		line-height: 1.05;
	}
	.wish-dialog .done {
		margin-left: auto;
	}
	.wishes {
		display: flex;
		flex-direction: column;
	}
	.wishes form {
		display: contents;
	}
	.wish {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 48px;
		width: 100%;
		border: 0;
		border-bottom: 1px solid var(--line);
		background: none;
		color: var(--ink);
		text-align: left;
		cursor: pointer;
		padding: 4px 0;
	}
	.wish .write {
		flex: 1;
		font-size: 21px;
	}
	.wish.dim {
		cursor: not-allowed;
	}
	.wish.dim .write {
		color: var(--faint);
	}
	.wish:disabled:not(.dim) {
		cursor: progress;
	}
	.gift-status {
		margin: 16px 0 0;
		padding-top: 4px;
		border-top: 1px solid var(--line);
	}
	.gift-status form {
		display: contents;
	}
	.gift-status .meta {
		margin: 6px 0 0;
	}
	.received {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 8px 0 0;
	}
	.note-actions {
		margin-top: 16px;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 16px;
	}
	.join {
		margin-top: 32px;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px 20px;
	}
	.organiser {
		margin-top: 32px;
		padding-top: 24px;
		border-top: 1px solid var(--rule);
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px 16px;
	}
	.organiser form {
		margin: 0;
	}
	.edit {
		margin-top: 20px;
		display: flex;
		flex-direction: column;
		gap: 18px;
	}
	aside .h2 {
		margin: 0;
		font-size: 32px;
	}
	.head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
	}
	.people {
		margin-top: 10px;
	}
	.person {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 8px 0;
		border-bottom: 1px solid var(--rule);
		min-height: 44px;
	}
	.person .write {
		flex: 1;
		font-size: 21px;
	}
	.role {
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--tape);
		color: var(--ink2);
		font-size: 12px;
		font-weight: 600;
		text-transform: capitalize;
	}
	.small {
		height: 32px;
		font-size: 13px;
	}
	.link-row {
		display: flex;
		gap: 8px;
	}
	.link-row input {
		flex: 1;
		min-width: 0;
		height: 44px;
		padding: 0 12px;
		border-radius: 8px;
		border: 1px solid var(--line);
		background: var(--desk);
		color: var(--ink);
		font: 14px var(--font-ui);
	}
	.excl {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		border-bottom: 1px solid var(--rule);
		min-height: 44px;
	}
	.excl .write {
		font-size: 20px;
	}
	.invite-form {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 4px;
		margin-top: 16px;
	}
	.invite-form .copy {
		margin: 0 0 4px;
	}
	.invite-form > .btn {
		align-self: flex-start;
		margin-top: 12px;
	}
	.invited {
		margin-top: 20px;
	}
	.invitee {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.member-address {
		padding: 12px 0 16px;
		border-bottom: 1px solid var(--rule);
	}
	.excl-form {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 8px;
		margin-top: 12px;
	}
	.select {
		flex: 1 1 100px;
		min-width: 0;
		font-family: var(--font-write);
		font-size: 19px;
	}
	.how {
		padding: 0 4px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.how-title {
		margin: 0;
		font-size: 16px;
		font-weight: 600;
	}
	.step {
		display: flex;
		gap: 12px;
	}
	.num {
		font-size: 28px;
		color: var(--gold-text);
	}
	.step p {
		margin: 0;
		font-size: 14px;
		line-height: 1.5;
		color: var(--ink2);
	}
	@media (max-width: 600px) {
		.page :global(.invite) {
			padding: 40px 18px 28px 44px !important;
		}
		.page :global(.invite > .margin) {
			left: 26px !important;
		}
	}
	.calendar-link {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		margin-top: 4px;
		font-size: 13px;
		color: var(--ink2);
	}
</style>
