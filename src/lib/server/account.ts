import { and, asc, desc, eq, inArray, isNotNull, ne, or, sql } from 'drizzle-orm';
import { db } from './db';
import {
	emailPref,
	friendGroup,
	friendGroupMember,
	giftAttribution,
	giftBudget,
	giftContact,
	giftThanks,
	item,
	itemClaim,
	itemImage,
	itemLink,
	itemList,
	list,
	listExtra,
	listExtraWith,
	listOccasion,
	listShare,
	listViewer,
	receivedFrom,
	receivedGift,
	santa,
	santaMember,
	santaMessage,
	user,
	verification
} from './db/schema';
import { newId } from './ids';
import { deleteAllItemImages } from './images';
import { allReceived } from './gifts';
import { getEmailPrefs } from './emailPrefs';
import { getAbout } from './about';
import { imageUrl } from '#lib/images';

/** What other people see where someone who deleted their account used to be. */
export const DELETED_NAME = 'Deleted account';

/** For the account page: what deleting would take away, and the presents it affects. */
export async function accountSummary(userId: string) {
	const [[lists], [items], [claims], [ideas]] = await Promise.all([
		db.select({ n: sql<number>`count(*)` }).from(list).where(eq(list.ownerId, userId)),
		db.select({ n: sql<number>`count(*)` }).from(item).where(eq(item.ownerId, userId)),
		db.select({ n: sql<number>`count(*)` }).from(itemClaim).where(eq(itemClaim.userId, userId)),
		db
			.select({ n: sql<number>`count(*)` })
			.from(listExtra)
			.where(and(eq(listExtra.claimerId, userId), isNotNull(listExtra.status)))
	]);
	return { lists: Number(lists.n), items: Number(items.n), presents: Number(claims.n) + Number(ideas.n) };
}

/**
 * Delete someone's account and everything that's theirs: lists, items, pictures, notes, groups,
 * Secret Santas, sign-in details.
 *
 * Other people's records of them aren't theirs to take away, so those move to an anonymous
 * "Deleted account" in their place: presents noted as from them, "received from" ticks, thanks,
 * and ideas they added that someone else is now getting.
 *
 * Their own presents for other people (reservations and ideas they're getting):
 *  - `keepPresents`: stay, under "Deleted account", so nobody buys the same thing again. Bought
 *    ones are revealed to the owner as usual.
 *  - otherwise: given up, so each goes back on its list for someone else to get.
 */
export async function deleteAccount(me: { id: string; email: string }, keepPresents: boolean) {
	// Pictures live in storage, outside the database, so remove those files first.
	const items = await db.select({ id: item.id }).from(item).where(eq(item.ownerId, me.id));
	for (const it of items) await deleteAllItemImages(it.id);

	await db.transaction(async (tx) => {
		const ghost = newId();
		await tx.insert(user).values({ id: ghost, name: DELETED_NAME, email: `deleted-${ghost}@deleted.invalid`, emailVerified: false });
		// It can't sign in, and it never gets email.
		await tx.insert(emailPref).values({ userId: ghost, listReminders: false, buyingReminders: false, santaReminders: false, priceAlerts: false });

		if (keepPresents) {
			await tx.update(itemClaim).set({ userId: ghost }).where(eq(itemClaim.userId, me.id));
			await tx.update(listExtra).set({ claimerId: ghost }).where(eq(listExtra.claimerId, me.id));
			await tx.update(giftAttribution).set({ claimerId: ghost }).where(eq(giftAttribution.claimerId, me.id));
			// Owners can still mark "received from" them, to see what was bought.
			await tx.update(listViewer).set({ userId: ghost }).where(eq(listViewer.userId, me.id));
		} else {
			await tx.delete(itemClaim).where(eq(itemClaim.userId, me.id));
			// Ideas someone else added go back to being ideas anyone can get; their own "I got this" go.
			const given = await tx
				.select({ id: listExtra.id })
				.from(listExtra)
				.where(and(eq(listExtra.claimerId, me.id), ne(listExtra.userId, me.id)));
			if (given.length) await tx.delete(listExtraWith).where(inArray(listExtraWith.extraId, given.map((g) => g.id)));
			await tx
				.update(listExtra)
				.set({ claimerId: null, status: null, occasionId: null })
				.where(and(eq(listExtra.claimerId, me.id), ne(listExtra.userId, me.id)));
			await tx.delete(listExtra).where(and(eq(listExtra.claimerId, me.id), eq(listExtra.userId, me.id)));
		}
		// Ideas they added that someone is getting stay on the list; unclaimed ones go with them.
		await tx
			.update(listExtra)
			.set({ userId: ghost })
			.where(and(eq(listExtra.userId, me.id), isNotNull(listExtra.claimerId)));

		// Other people's records of presents from them.
		await tx.update(receivedFrom).set({ giverId: ghost }).where(eq(receivedFrom.giverId, me.id));
		await tx.update(receivedGift).set({ giverId: ghost }).where(eq(receivedGift.giverId, me.id));
		await tx.update(giftAttribution).set({ giverId: ghost }).where(eq(giftAttribution.giverId, me.id));
		await tx.update(giftThanks).set({ personId: ghost }).where(eq(giftThanks.personId, me.id));

		// Groups they run pass to the longest-standing member (or go, if nobody's left).
		const run = await tx.select({ id: friendGroup.id }).from(friendGroup).where(eq(friendGroup.ownerId, me.id));
		for (const g of run) {
			const [next] = await tx
				.select({ userId: friendGroupMember.userId })
				.from(friendGroupMember)
				.where(and(eq(friendGroupMember.groupId, g.id), ne(friendGroupMember.userId, me.id)))
				.orderBy(asc(friendGroupMember.joinedAt))
				.limit(1);
			if (next) await tx.update(friendGroup).set({ ownerId: next.userId }).where(eq(friendGroup.id, g.id));
			else await tx.delete(friendGroup).where(eq(friendGroup.id, g.id));
		}

		// Secret Santas they organise pass to an admin if there is one, else the longest-standing
		// member, so an exchange already under way carries on. Their own place in any exchange goes with the account.
		const organised = await tx.select({ id: santa.id }).from(santa).where(eq(santa.ownerId, me.id));
		for (const s of organised) {
			const [next] = await tx
				.select({ userId: santaMember.userId })
				.from(santaMember)
				.where(and(eq(santaMember.santaId, s.id), ne(santaMember.userId, me.id)))
				.orderBy(desc(santaMember.isAdmin), asc(santaMember.joinedAt))
				.limit(1);
			if (next) await tx.update(santa).set({ ownerId: next.userId }).where(eq(santa.id, s.id));
			else {
				await tx.delete(list).where(eq(list.santaId, s.id));
				await tx.delete(santa).where(eq(santa.id, s.id));
			}
		}

		// Unused sign-in codes sent to their address.
		await tx.delete(verification).where(sql`right(${verification.identifier}, char_length(${me.email})) = ${me.email}`);

		// Everything else of theirs goes with the account row (lists, items, links, shares,
		// sessions, passkeys, notes, memberships, budgets, messages…).
		await tx.delete(user).where(eq(user.id, me.id));
	});
}

/**
 * Everything Wrappy holds about someone, as plain data for "Download my data". Only what they can
 * see in the app: never who reserved what on their own lists, unless they've already been shown.
 */
export async function exportAccount(userId: string, origin: string) {
	const [me] = await db.select().from(user).where(eq(user.id, userId));
	const lists = await db.select().from(list).where(eq(list.ownerId, userId));
	const listIds = lists.map((l) => l.id);
	const items = await db.select().from(item).where(eq(item.ownerId, userId));
	const itemIds = items.map((i) => i.id);

	const [
		occasions,
		shares,
		onLists,
		links,
		images,
		myClaims,
		myIdeas,
		received,
		contacts,
		thanked,
		groups,
		santas,
		messages,
		budgets,
		prefs,
		about
	] = await Promise.all([
		listIds.length ? db.select().from(listOccasion).where(inArray(listOccasion.listId, listIds)) : [],
		listIds.length ? db.select({ listId: listShare.listId, email: listShare.email }).from(listShare).where(inArray(listShare.listId, listIds)) : [],
		itemIds.length ? db.select().from(itemList).where(inArray(itemList.itemId, itemIds)) : [],
		itemIds.length ? db.select().from(itemLink).where(inArray(itemLink.itemId, itemIds)) : [],
		itemIds.length ? db.select().from(itemImage).where(inArray(itemImage.itemId, itemIds)) : [],
		db
			.select({ title: item.title, for: user.name, status: itemClaim.status, amount: itemClaim.amount, currency: item.currency })
			.from(itemClaim)
			.innerJoin(item, eq(item.id, itemClaim.itemId))
			.innerJoin(user, eq(user.id, item.ownerId))
			.where(eq(itemClaim.userId, userId)),
		db
			.select({ title: listExtra.title, list: list.title, gettingIt: listExtra.claimerId, status: listExtra.status })
			.from(listExtra)
			.innerJoin(list, eq(list.id, listExtra.listId))
			.where(or(eq(listExtra.userId, userId), eq(listExtra.claimerId, userId))),
		allReceived(userId),
		db.select({ id: giftContact.id, name: giftContact.name }).from(giftContact).where(eq(giftContact.ownerId, userId)),
		db.select({ personId: giftThanks.personId }).from(giftThanks).where(eq(giftThanks.ownerId, userId)),
		db
			.select({ name: friendGroup.name, ownerId: friendGroup.ownerId })
			.from(friendGroupMember)
			.innerJoin(friendGroup, eq(friendGroup.id, friendGroupMember.groupId))
			.where(eq(friendGroupMember.userId, userId)),
		db
			.select({ santa, assignedTo: user.name, address: santaMember.address })
			.from(santaMember)
			.innerJoin(santa, eq(santa.id, santaMember.santaId))
			.leftJoin(user, eq(user.id, santaMember.assignedToId))
			.where(eq(santaMember.userId, userId)),
		db
			.select()
			.from(santaMessage)
			.where(or(eq(santaMessage.giverId, userId), eq(santaMessage.recipientId, userId))),
		db
			.select({ for: user.name, amount: giftBudget.amount, currency: giftBudget.currency })
			.from(giftBudget)
			.innerJoin(user, eq(user.id, giftBudget.recipientId))
			.where(eq(giftBudget.userId, userId)),
		getEmailPrefs(userId),
		getAbout(userId)
	]);

	const listTitle = new Map(lists.map((l) => [l.id, l.title]));
	return {
		exportedAt: new Date().toISOString(),
		account: {
			name: me.name,
			email: me.email,
			username: me.username,
			currency: me.currency,
			joined: me.createdAt,
			emails: prefs
		},
		aboutMe: about,
		lists: lists.map((l) => ({
			title: l.title,
			description: l.description,
			date: l.eventDate,
			visibility: l.visibility,
			archived: !!l.archivedAt,
			occasions: occasions.filter((o) => o.listId === l.id).map((o) => ({ name: o.name, date: o.occasionDate, opened: !!o.openedAt })),
			invited: shares.filter((s) => s.listId === l.id).map((s) => s.email)
		})),
		items: items.map((i) => ({
			title: i.title,
			notes: i.notes,
			price: i.price,
			currency: i.currency,
			wanted: i.quantity,
			mostWanted: i.mostWanted,
			groupGift: i.groupGift,
			archived: !!i.archivedAt,
			onLists: onLists.filter((x) => x.itemId === i.id).map((x) => listTitle.get(x.listId)),
			links: links.filter((x) => x.itemId === i.id).map((x) => ({ url: x.url, label: x.label })),
			pictures: images.filter((x) => x.itemId === i.id).map((x) => new URL(imageUrl(x.storageKey, 'large'), origin).href)
		})),
		presentsImGiving: [
			...myClaims.map((c) => ({ title: c.title, for: c.for, status: c.status, chippingIn: c.amount, currency: c.currency })),
			...myIdeas
				.filter((x) => x.gettingIt === userId)
				.map((x) => ({ title: x.title, onList: x.list, status: x.status }))
		],
		ideasIAdded: myIdeas.filter((x) => x.gettingIt !== userId).map((x) => ({ title: x.title, onList: x.list })),
		presentsReceived: {
			fromLists: received.fromLists.map((g) => ({ title: g.title, price: g.price, currency: g.currency })),
			noted: received.noted.map((g) => ({ title: g.title })),
			offList: received.extras.map((g) => ({ title: g.title }))
		},
		peopleNotOnWrappy: contacts.map((c) => ({ name: c.name, thanked: thanked.some((t) => t.personId === c.id) })),
		groups: groups.map((g) => ({ name: g.name, runByMe: g.ownerId === userId })),
		secretSantas: santas.map(({ santa: s, assignedTo, address }) => ({
			name: s.name,
			organisedByMe: s.ownerId === userId,
			date: s.exchangeDate,
			drawn: s.status === 'drawn',
			buyingFor: assignedTo,
			myAddress: address
		})),
		// Messages with your Santa never say who they are; messages to the person you're buying for do.
		santaMessages: messages.map((m) => ({
			sent: m.createdAt,
			body: m.body,
			from: (m.fromGiver ? m.giverId : m.recipientId) === userId ? 'me' : m.fromGiver ? 'my Secret Santa' : 'the person I’m buying for'
		})),
		budgets: budgets.map((b) => ({ for: b.for, amount: b.amount, currency: b.currency }))
	};
}
