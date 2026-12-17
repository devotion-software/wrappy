import { error, fail, redirect } from '@sveltejs/kit';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { item, itemList, list, santa, santaExclusion, user } from '#lib/server/db/schema';
import {
	addPersonToSanta,
	cancelInvite,
	exclusionsOf,
	getSanta,
	invitesOf,
	inviteToSanta,
	joinSanta,
	lastAddress,
	leaveSanta,
	markSantaSeen,
	membersOf,
	parseEmail,
	parsePersonName,
	runDraw,
	setAddress,
	setGiftStatus,
	setSantaAdmin,
	type SantaRow
} from '#lib/server/santa';
import { myFriends } from '#lib/server/friends';
import { getAbout } from '#lib/server/about';
import { takeSantaInviteBudget } from '#lib/server/rateLimit';
import { parseAddress, parseSantaForm } from '#lib/server/santaForm';
import { addItemToList } from '#lib/server/lists';
import { santaPriceProblem } from '#lib/server/items';
import { formatPrice } from '#lib/format';
import { deleteMessage, myThreads, sendMessage } from '#lib/server/santaMessages';
import { takeMessageBudget } from '#lib/server/rateLimit';
import type { Actions, PageServerLoad, RequestEvent } from './$types';
import { needsConfirming } from '#lib/server/confirmed';

async function context(event: RequestEvent | Parameters<PageServerLoad>[0]) {
	const me = event.locals.user!;
	const s = await getSanta(event.params.id);
	if (!s) error(404, 'Secret Santa not found');
	const members = await membersOf(s.id);
	const mine = members.find((m) => m.userId === me.id) ?? null;
	const isOwner = s.ownerId === me.id;
	// Admins the organiser picked can run the exchange too.
	const isOrganiser = isOwner || !!mine?.isAdmin;
	// Non-members can't see an exchange (they join via the link instead).
	if (!mine && !isOwner) error(404, 'Secret Santa not found');
	return { me, s, members, mine, isOrganiser, isOwner };
}

export const load: PageServerLoad = async (event) => {
	const { me, s, members, mine, isOrganiser, isOwner } = await context(event);
	// Someone the organiser added has now signed in and opened it: they count as joined.
	if (mine && !mine.seenAt) {
		await markSantaSeen(s.id, me.id);
		mine.seenAt = new Date();
	}
	const [organiser] = await db.select({ name: user.name }).from(user).where(eq(user.id, s.ownerId));

	// My Santa wish list + my other wishes that fit the budget.
	let wishes: { id: string; title: string; price: string | null; currency: string; onList: boolean; fits: boolean }[] = [];
	if (mine?.listId) {
		const [onList, all] = await Promise.all([
			db.select({ itemId: itemList.itemId }).from(itemList).where(eq(itemList.listId, mine.listId)),
			db
				.select()
				.from(item)
				.where(and(eq(item.ownerId, me.id), isNull(item.archivedAt)))
				.orderBy(asc(item.title))
		]);
		const on = new Set(onList.map((r) => r.itemId));
		wishes = all.map((it) => ({
			id: it.id,
			title: it.title,
			price: it.price,
			currency: it.currency,
			onList: on.has(it.id),
			fits:
				s.priceLimit === null ||
				it.price === null ||
				(it.currency === s.currency && Number(it.price) <= Number(s.priceLimit))
		}));
	}

	const recipient = mine?.assignedToId ? members.find((m) => m.userId === mine.assignedToId) : null;
	// Whether someone drew me (never who): my present's sent/received marks live on my own row.
	const hasSanta = !!mine && s.status === 'drawn' && members.some((m) => m.assignedToId === me.id);
	// Their About me helps choose; it goes to anyone who can see one of their lists, which their Santa can.
	const recipientAbout = recipient ? await getAbout(recipient.userId) : null;
	const threads = mine ? await myThreads(s, me.id) : { toRecipient: null, toSanta: null };
	const byId = new Map(members.map((m) => [m.userId, m.name]));
	const friends = isOrganiser ? await myFriends(me.id) : [];
	const friendIds = new Set(friends.map((f) => f.id));

	return {
		santa: {
			id: s.id,
			name: s.name,
			description: s.description,
			budget: formatPrice(s.priceLimit, s.currency),
			priceLimit: s.priceLimit,
			currency: s.currency,
			exchangeDate: s.exchangeDate,
			status: s.status,
			drawnAt: s.drawnAt,
			requireAddress: s.requireAddress
		},
		organiserName: organiser?.name ?? '',
		isOrganiser,
		// Only the person who made it can delete it or choose admins.
		isOwner,
		// Assignments are private: never send other members' matches to the browser.
		// joined: false while the organiser added them and they haven't opened it themselves yet.
		// Sent/received are about each person's own present, so they don't say who drew whom. Only the
		// organiser and admins see them, to chase up anyone still waiting.
		members: members.map((m) => ({
			id: m.userId,
			name: m.name,
			joined: m.seenAt !== null,
			// Who runs it: the person who made it, and anyone they made an admin.
			role: m.userId === s.ownerId ? ('organiser' as const) : m.isAdmin ? ('admin' as const) : null,
			giftSent: isOrganiser && m.giftSentAt !== null,
			giftReceived: isOrganiser && m.giftReceivedAt !== null
		})),
		me: mine
			? {
					listId: mine.listId,
					address: mine.address,
					// My present, once someone has drawn me.
					gift: hasSanta ? { sent: mine.giftSentAt !== null, received: mine.giftReceivedAt !== null } : null,
					// Pre-fill from another exchange when they haven't given one here yet.
					suggestedAddress: s.requireAddress && !mine.address ? await lastAddress(me.id, s.id) : null
				}
			: null,
		// The address is only for whoever drew them, and only when the exchange asks for one.
		recipient: recipient
			? {
					name: recipient.name,
					username: recipient.username,
					listId: recipient.listId,
					address: s.requireAddress ? recipient.address : null,
					about: recipientAbout,
					giftSent: recipient.giftSentAt !== null,
					giftReceived: recipient.giftReceivedAt !== null
				}
			: null,
		wishes,
		threads,
		organiser: isOrganiser
			? {
					joinToken: s.joinToken,
					// The organiser never sees an address someone gave themselves: only ones the organiser typed in.
					missingAddress: s.requireAddress ? members.filter((m) => !m.address).map((m) => m.userId) : [],
					typedAddresses: Object.fromEntries(
						members.filter((m) => m.address && m.addressByOrganiser).map((m) => [m.userId, m.address!])
					) as Record<string, string>,
					invites: (await invitesOf(s.id)).map((i) => ({ id: i.id, label: i.userId && friendIds.has(i.userId) ? i.name! : i.email })),
					// Friends who aren't playing yet, to invite or add in one tap.
					friends: friends.filter((f) => !members.some((m) => m.userId === f.id)).map((f) => ({ id: f.id, name: f.name })),
					// Pairs are stored in id order; show the names alphabetically so the order is predictable.
					exclusions: (await exclusionsOf(s.id)).map((e) => {
						const [aName, bName] = [byId.get(e.userA) ?? '?', byId.get(e.userB) ?? '?'].sort((x, y) =>
							x.localeCompare(y)
						);
						return { a: e.userA, b: e.userB, aName, bName };
					})
				}
			: null
	};
};

function requireOrganiser(isOrganiser: boolean) {
	if (!isOrganiser) error(403, 'Only the organiser can do that.');
}
function requireOwner(isOwner: boolean) {
	if (!isOwner) error(403, 'Only the person who set this up can do that.');
}
function requireOpen(s: SantaRow) {
	if (s.status !== 'open') error(400, 'Names have already been drawn.');
}

export const actions: Actions = {
	// ── Anonymous messages (once names are drawn) ─────────────────────────────
	message: async (event) => {
		const { me, s, mine } = await context(event);
		if (!mine) error(403, 'Only people taking part can send messages.');
		const fd = await event.request.formData();
		const to = String(fd.get('to') ?? '');
		if (to !== 'recipient' && to !== 'santa') error(400, 'Unknown conversation');
		if (!(await takeMessageBudget(me.id))) {
			return fail(429, { messageError: { to, message: "You've sent a lot of messages. Try again in a while." } });
		}
		const res = await sendMessage(s, me, to === 'recipient' ? 'toRecipient' : 'toSanta', String(fd.get('body') ?? ''), event.url.origin);
		if ('error' in res) return fail(400, { messageError: { to, message: res.error } });
		return { messageSent: to };
	},
	deleteMessage: needsConfirming(async (event) => {
		const { me, s, mine } = await context(event);
		if (!mine) error(403, 'Only people taking part can delete messages.');
		const fd = await event.request.formData();
		if (!(await deleteMessage(s, me.id, String(fd.get('messageId') ?? '')))) error(404, 'Message not found');
		return { messageDeleted: true };
	}),

	// ── Present sent / received (once names are drawn) ────────────────────────
	/** The Santa says the present for the person they drew is on its way (on=0 to undo). */
	giftSent: async (event) => {
		const { s, members, mine } = await context(event);
		if (s.status !== 'drawn' || !mine?.assignedToId) error(400, "You haven't drawn anyone yet.");
		const on = (await event.request.formData()).get('on') === '1';
		await setGiftStatus(s, mine.assignedToId, 'sent', on, { giverId: mine.userId, recipientName: members.find((m) => m.userId === mine.assignedToId)?.name ?? '' });
		return { giftSent: on };
	},
	/** The person drawn says their present has arrived, once their Santa has marked it sent (on=0 to undo). */
	giftReceived: async (event) => {
		const { me, s, members, mine } = await context(event);
		const giver = mine && s.status === 'drawn' ? members.find((m) => m.assignedToId === me.id) : null;
		if (!giver) error(400, 'No one has drawn you yet.');
		const on = (await event.request.formData()).get('on') === '1';
		// Ticking it needs the Santa to have said it's sent; undoing is always allowed.
		if (on && !mine!.giftSentAt) error(400, "Your Santa hasn't said they've sent it yet.");
		await setGiftStatus(s, me.id, 'received', on, { giverId: giver.userId, recipientName: me.name });
		return { giftReceived: on };
	},

	// ── Organiser ─────────────────────────────────────────────────────────────
	update: async (event) => {
		const { s, isOrganiser } = await context(event);
		requireOrganiser(isOrganiser);
		const parsed = parseSantaForm(await event.request.formData());
		if ('error' in parsed) return fail(400, { settingsError: parsed.error });
		// Budget and currency are locked once names are drawn, since wishes were chosen against them.
		const input = s.status === 'open' ? parsed.input : { ...parsed.input, priceLimit: s.priceLimit, currency: s.currency };
		await db.update(santa).set(input).where(eq(santa.id, s.id));
		return { saved: true };
	},

	addExclusion: async (event) => {
		const { s, members, isOrganiser } = await context(event);
		requireOrganiser(isOrganiser);
		requireOpen(s);
		const fd = await event.request.formData();
		const a = String(fd.get('a') ?? '');
		const b = String(fd.get('b') ?? '');
		const ids = new Set(members.map((m) => m.userId));
		if (!ids.has(a) || !ids.has(b) || a === b) return fail(400, { exclusionError: 'Pick two different people.' });
		const [x, y] = [a, b].sort();
		await db.insert(santaExclusion).values({ santaId: s.id, userA: x, userB: y }).onDuplicateKeyUpdate({ set: { userA: x } });
		return { excluded: true };
	},

	removeExclusion: async (event) => {
		const { s, isOrganiser } = await context(event);
		requireOrganiser(isOrganiser);
		requireOpen(s);
		const fd = await event.request.formData();
		await db
			.delete(santaExclusion)
			.where(
				and(
					eq(santaExclusion.santaId, s.id),
					eq(santaExclusion.userA, String(fd.get('a') ?? '')),
					eq(santaExclusion.userB, String(fd.get('b') ?? ''))
				)
			);
		return { excluded: true };
	},

	/** Invite a friend (friendId) or an email address; they join themselves through the link. */
	invite: async (event) => {
		const { me, s, isOrganiser } = await context(event);
		requireOrganiser(isOrganiser);
		requireOpen(s);
		const fd = await event.request.formData();
		const friendId = String(fd.get('friendId') ?? '');
		let who: { friendId: string } | { email: string };
		if (friendId) who = { friendId };
		else {
			const parsed = parseEmail(fd.get('email'));
			if ('error' in parsed) return fail(400, { inviteError: parsed.error, inviteEmail: String(fd.get('email') ?? '') });
			who = parsed;
		}
		if (!(await takeSantaInviteBudget(me.id))) return fail(429, { inviteError: "You've sent a lot of invites. Wait a while and try again.", inviteEmail: 'email' in who ? who.email : '' });
		const res = await inviteToSanta(s, me, who, event.url.origin);
		if ('error' in res) return fail(400, { inviteError: res.error, inviteEmail: 'email' in who ? who.email : '' });
		return { invited: res.invited };
	},

	cancelInvite: async (event) => {
		const { s, isOrganiser } = await context(event);
		requireOrganiser(isOrganiser);
		await cancelInvite(s.id, String((await event.request.formData()).get('inviteId') ?? ''));
		return { inviteCancelled: true };
	},

	/** Add someone straight in: a friend, or a name + email (making them an account if needed). */
	addPerson: async (event) => {
		const { me, s, isOrganiser } = await context(event);
		requireOrganiser(isOrganiser);
		requireOpen(s);
		const fd = await event.request.formData();
		const echo = { name: String(fd.get('name') ?? ''), email: String(fd.get('email') ?? ''), address: String(fd.get('address') ?? '') };
		const bad = (message: string) => fail(400, { addError: message, add: echo });
		const friendId = String(fd.get('friendId') ?? '');
		let who: { friendId: string } | { name: string; email: string };
		if (friendId) who = { friendId };
		else {
			const name = parsePersonName(fd.get('name'));
			if ('error' in name) return bad(name.error);
			const email = parseEmail(fd.get('email'));
			if ('error' in email) return bad(email.error);
			who = { name: name.name, email: email.email };
		}
		const addr = parseAddress(fd.get('address'));
		if ('error' in addr) return bad(addr.error);
		if (!(await takeSantaInviteBudget(me.id))) return fail(429, { addError: "You've added a lot of people. Wait a while and try again.", add: echo });
		const res = await addPersonToSanta(s, me, who, s.requireAddress ? addr.address : null, event.url.origin);
		if ('error' in res) return bad(res.error);
		return { added: res.added };
	},

	/** The organiser fills in an address for someone who hasn't given one (or changes one they typed). */
	setMemberAddress: async (event) => {
		const { s, members, isOrganiser } = await context(event);
		requireOrganiser(isOrganiser);
		if (!s.requireAddress) error(400, "This Secret Santa doesn't ask for addresses.");
		const fd = await event.request.formData();
		const userId = String(fd.get('userId') ?? '');
		const m = members.find((x) => x.userId === userId);
		if (!m) error(404, 'Not taking part');
		// Never overwrite (or reveal) an address the person gave themselves.
		if (m.address && !m.addressByOrganiser) return fail(400, { memberAddressError: { userId, message: `${m.name} has already given an address.` } });
		const parsed = parseAddress(fd.get('address'));
		if ('error' in parsed) return fail(400, { memberAddressError: { userId, message: parsed.error } });
		await setAddress(s.id, userId, parsed.address, true);
		return { memberAddressSaved: userId };
	},

	removeMember: needsConfirming(async (event) => {
		const { s, isOrganiser } = await context(event);
		requireOrganiser(isOrganiser);
		const userId = String((await event.request.formData()).get('userId') ?? '');
		// Admins can't take the organiser out; the organiser leaves themselves if they want to.
		if (userId === s.ownerId) error(403, "The organiser can't be removed.");
		await leaveSanta(s, userId);
		return { removed: true };
	}),

	draw: needsConfirming(async (event) => {
		const { s, isOrganiser } = await context(event);
		requireOrganiser(isOrganiser);
		const problem = await runDraw(s, event.url.origin);
		if (problem) return fail(400, { drawError: problem });
		return { drawn: true };
	}),

	/** The organiser makes someone taking part an admin (on=1), or stops them being one (on=0). */
	setAdmin: async (event) => {
		const { s, isOwner } = await context(event);
		requireOwner(isOwner);
		const fd = await event.request.formData();
		const userId = String(fd.get('userId') ?? '');
		if (userId === s.ownerId) error(400, "You're already the organiser.");
		if (!(await setSantaAdmin(s.id, userId, fd.get('on') === '1'))) error(404, 'Not taking part');
		return { adminChanged: userId };
	},

	deleteSanta: needsConfirming(async (event) => {
		const { s, members, isOwner } = await context(event);
		requireOwner(isOwner);
		// Members' Santa lists hold references to their own items; deleting the lists keeps the items.
		await db.transaction(async (tx) => {
			for (const m of members) if (m.listId) await tx.delete(itemList).where(eq(itemList.listId, m.listId));
		});
		await db.delete(list).where(eq(list.santaId, s.id));
		await db.delete(santa).where(eq(santa.id, s.id));
		redirect(303, '/santa');
	}),

	// ── Members ───────────────────────────────────────────────────────────────
	join: async (event) => {
		const { me, s } = await context(event);
		await joinSanta(s, me.id);
		return { joined: true };
	},

	saveAddress: async (event) => {
		const { me, s, mine } = await context(event);
		if (!mine) error(403, "You're not taking part in this one.");
		const parsed = parseAddress((await event.request.formData()).get('address'));
		if ('error' in parsed) return fail(400, { addressError: parsed.error });
		if (!parsed.address && s.requireAddress) return fail(400, { addressError: 'Enter your address so your Santa knows where to send it.' });
		await setAddress(s.id, me.id, parsed.address);
		return { addressSaved: true };
	},

	leave: needsConfirming(async (event) => {
		const { me, s } = await context(event);
		await leaveSanta(s, me.id);
		redirect(303, '/santa');
	}),

	toggleWish: async (event) => {
		const { me, mine } = await context(event);
		if (!mine?.listId) error(400, "You're not taking part in this one.");
		const fd = await event.request.formData();
		const itemId = String(fd.get('itemId') ?? '');
		const [it] = await db
			.select()
			.from(item)
			.where(and(eq(item.id, itemId), eq(item.ownerId, me.id), isNull(item.archivedAt)))
			.limit(1);
		if (!it) error(404, 'Item not found');
		if (fd.get('on') === '1') {
			const problem = await santaPriceProblem(mine.listId, it);
			if (problem) return fail(400, { wishError: { itemId, message: problem } });
			await addItemToList(mine.listId, it.id);
		} else {
			await db.delete(itemList).where(and(eq(itemList.listId, mine.listId), eq(itemList.itemId, it.id)));
		}
		return { toggled: itemId };
	}
};
