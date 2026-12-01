<script lang="ts">
	import Avatar from '#lib/components/ui/Avatar.svelte';
	import ListCard from '#lib/components/ListCard.svelte';
	import AboutCard from '#lib/components/AboutCard.svelte';
	import Icon from '#lib/components/ui/Icon.svelte';
	import { enhance } from '$app/forms';

	let { data } = $props();
	const isMe = $derived(data.user?.id === data.profileUserId);
</script>

<svelte:head><title>{data.profile.name}'s wish lists — Wrappy</title></svelte:head>

<main class="container page">
	<div class="who">
		<Avatar name={data.profile.name} size={64} onDesk />
		<div>
			<h1 class="hand">{data.profile.name}</h1>
			<p class="meta">@{data.profile.username}</p>
		</div>
		{#if data.user && !isMe}
			<form method="POST" action={data.isFriend ? '?/removeFriend' : '?/addFriend'} class="friend-form" use:enhance>
				{#if data.isFriend}
					<button class="btn btn-outline btn-md" aria-label="Remove {data.profile.name} from your friends"
						><Icon name="tick" size={16} strokeWidth={2.4} />Friends</button
					>
				{:else}
					<button class="btn btn-dark btn-md"><Icon name="plus" size={16} />Add friend</button>
				{/if}
			</form>
		{/if}
	</div>

	{#if data.about}
		<div class="about"><AboutCard about={data.about} name={data.profile.name.split(' ')[0]} /></div>
	{:else if isMe}
		<p class="meta"><a href="/account#about">Add your sizes and favourites</a> to help friends choose.</p>
	{/if}

	<section class="block">
		<h2 class="section-title">Public lists</h2>
		<div class="grid">
			{#each data.lists as card, i (card.id)}
				<ListCard {card} index={i} />
			{:else}
				<p class="empty">
					{#if isMe}
						None of your lists are public yet. Open a list, choose <strong>Edit list</strong>, and set it to public.
					{:else}
						{data.profile.name} hasn't made any lists public yet.
					{/if}
				</p>
			{/each}
		</div>
	</section>

	{#if data.sharedLists.length}
		<section class="block">
			<div>
				<h2 class="section-title">Shared with you</h2>
				<p class="meta note">Private lists {data.profile.name} has shared with you. Only you see these here.</p>
			</div>
			<div class="grid">
				{#each data.sharedLists as card, i (card.id)}
					<ListCard {card} index={data.lists.length + i} />
				{/each}
			</div>
		</section>
	{/if}
</main>

<style>
	.page {
		padding-top: 48px;
		padding-bottom: 80px;
		display: flex;
		flex-direction: column;
		gap: 40px;
	}
	.about {
		max-width: 520px;
	}
	.who {
		display: flex;
		align-items: center;
		gap: 18px;
	}
	h1 {
		margin: 0;
		font-size: 60px;
	}
	.friend-form {
		margin-left: auto;
	}
	.who .meta {
		margin: 4px 0 0;
		font-size: 15px;
	}
	.block {
		display: flex;
		flex-direction: column;
		gap: 20px;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
		gap: 24px;
	}
	.note {
		margin: 6px 0 0;
		font-size: 15px;
	}
	.empty {
		margin: 0;
		font-size: 15px;
		line-height: 1.5;
		color: var(--ink2);
		grid-column: 1 / -1;
	}
</style>
