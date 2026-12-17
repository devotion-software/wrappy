import {
	mysqlTable,
	varchar,
	text,
	timestamp,
	boolean,
	int,
	decimal,
	char,
	date,
	mysqlEnum,
	index,
	primaryKey,
	uniqueIndex,
	bigint,
	foreignKey
} from 'drizzle-orm/mysql-core';
import { user } from './auth.schema';

const id = (name = 'id') => varchar(name, { length: 22 });
const userRef = (name: string) => varchar(name, { length: 36 });
const created = () => timestamp('created_at', { fsp: 3 }).defaultNow().notNull();

// ── Lists & items ────────────────────────────────────────────────────────────

export const list = mysqlTable(
	'list',
	{
		id: id().primaryKey(),
		ownerId: userRef('owner_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		title: varchar('title', { length: 120 }).notNull(),
		description: text('description'),
		eventDate: date('event_date', { mode: 'string' }),
		// public = discoverable on the owner's profile; private = invite / secret link only.
		visibility: mysqlEnum('visibility', ['public', 'private']).default('private').notNull(),
		// Secret link token. Rotating it revokes everyone who joined through the old link.
		shareToken: varchar('share_token', { length: 40 }).unique(),
		// Set when this is a member's wish list for a Secret Santa exchange.
		santaId: id('santa_id'),
		// Set when the owner archives a past list: it leaves their lists page and profile, items stay.
		archivedAt: timestamp('archived_at', { fsp: 3 }),
		createdAt: created(),
		updatedAt: timestamp('updated_at', { fsp: 3 })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull()
	},
	(t) => [index('list_owner_idx').on(t.ownerId), index('list_santa_idx').on(t.santaId)]
);

/**
 * Occasions on one list, e.g. a birthday on 12 Dec and Christmas on 25 Dec. Guests say which one a
 * present is for, and the owner opens each occasion separately, so opening birthday presents
 * doesn't spoil Christmas. While a list has occasions, list.eventDate is kept at the last one.
 */
export const listOccasion = mysqlTable(
	'list_occasion',
	{
		id: id().primaryKey(),
		listId: id('list_id')
			.notNull()
			.references(() => list.id, { onDelete: 'cascade' }),
		name: varchar('name', { length: 80 }).notNull(),
		occasionDate: date('occasion_date', { mode: 'string' }).notNull(),
		// Set (one way) when the owner has opened this occasion's presents: its Bought claims show.
		openedAt: timestamp('opened_at', { fsp: 3 }),
		createdAt: created()
	},
	(t) => [index('list_occasion_list_idx').on(t.listId)]
);

/** Items belong to a user and can appear on any number of their lists (via item_list). */
export const item = mysqlTable(
	'item',
	{
		id: id().primaryKey(),
		ownerId: userRef('owner_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		title: varchar('title', { length: 200 }).notNull(),
		notes: text('notes'),
		price: decimal('price', { precision: 10, scale: 2 }),
		currency: char('currency', { length: 3 }).default('GBP').notNull(),
		mostWanted: boolean('most_wanted').default(false).notNull(),
		// How many the owner would like. Each claimer takes one; null means any number is fine.
		quantity: int('quantity').default(1),
		// Group gift: people chip in amounts (item_claim.amount) towards the price instead of claiming it.
		groupGift: boolean('group_gift').default(false).notNull(),
		// Set when the owner archives it: it's hidden everywhere (lists, counts, guests) but keeps its
		// lists, pictures and claims, so restoring puts it back exactly as it was.
		archivedAt: timestamp('archived_at', { fsp: 3 }),
		createdAt: created(),
		updatedAt: timestamp('updated_at', { fsp: 3 })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull()
	},
	(t) => [index('item_owner_idx').on(t.ownerId)]
);

export const itemList = mysqlTable(
	'item_list',
	{
		listId: id('list_id')
			.notNull()
			.references(() => list.id, { onDelete: 'cascade' }),
		itemId: id('item_id')
			.notNull()
			.references(() => item.id, { onDelete: 'cascade' }),
		sortOrder: int('sort_order').default(0).notNull(),
		addedAt: timestamp('added_at', { fsp: 3 }).defaultNow().notNull()
	},
	(t) => [primaryKey({ columns: [t.listId, t.itemId] }), index('item_list_item_idx').on(t.itemId)]
);

export const itemLink = mysqlTable(
	'item_link',
	{
		id: id().primaryKey(),
		itemId: id('item_id')
			.notNull()
			.references(() => item.id, { onDelete: 'cascade' }),
		url: varchar('url', { length: 2048 }).notNull(),
		label: varchar('label', { length: 200 }),
		sortOrder: int('sort_order').default(0).notNull(),
		// Price watching (server/priceWatch.ts): the shop's price when last checked.
		lastPrice: decimal('last_price', { precision: 10, scale: 2 }),
		lastCurrency: char('last_currency', { length: 3 }),
		checkedAt: timestamp('checked_at', { fsp: 3 }),
		createdAt: created()
	},
	(t) => [index('item_link_item_idx').on(t.itemId), index('item_link_checked_idx').on(t.checkedAt)]
);

/** Each price a watched link has shown, recorded when it changes. */
export const priceHistory = mysqlTable(
	'price_history',
	{
		id: id().primaryKey(),
		linkId: id('link_id')
			.notNull()
			.references(() => itemLink.id, { onDelete: 'cascade' }),
		price: decimal('price', { precision: 10, scale: 2 }).notNull(),
		currency: char('currency', { length: 3 }).notNull(),
		seenAt: created()
	},
	(t) => [index('price_history_link_idx').on(t.linkId)]
);

export const itemImage = mysqlTable(
	'item_image',
	{
		id: id().primaryKey(),
		itemId: id('item_id')
			.notNull()
			.references(() => item.id, { onDelete: 'cascade' }),
		source: mysqlEnum('source', ['upload', 'link']).notNull(),
		// The link this image was fetched from, so deleting the link can offer to remove it.
		linkId: id('link_id'),
		// Storage key prefix; variants live at `${key}-thumb.webp` and `${key}-large.webp`.
		storageKey: varchar('storage_key', { length: 200 }).notNull(),
		width: int('width'),
		height: int('height'),
		alt: varchar('alt', { length: 200 }),
		// Lowest sort order is the cover image.
		sortOrder: int('sort_order').default(0).notNull(),
		createdAt: created()
	},
	(t) => [index('item_image_item_idx').on(t.itemId)]
);

// ── Sharing ──────────────────────────────────────────────────────────────────

/** Private-list invites by email. userId is filled once someone with that email signs in. */
export const listShare = mysqlTable(
	'list_share',
	{
		id: id().primaryKey(),
		listId: id('list_id')
			.notNull()
			.references(() => list.id, { onDelete: 'cascade' }),
		email: varchar('email', { length: 255 }).notNull(),
		userId: userRef('user_id').references(() => user.id, { onDelete: 'cascade' }),
		// Set when the access comes from the list being shared with a group (see listGroupShare). The
		// sharer didn't type this email, so the share panel shows the person's name, never their
		// address. The row goes when they leave the group or the group stops having the list.
		groupId: id('group_id').references(() => friendGroup.id, { onDelete: 'cascade' }),
		createdAt: created()
	},
	(t) => [
		uniqueIndex('list_share_list_email_uq').on(t.listId, t.email),
		index('list_share_email_idx').on(t.email),
		index('list_share_user_idx').on(t.userId)
	]
);

/** Signed-in people who have opened a list. viaLink rows grant access to private lists. */
export const listViewer = mysqlTable(
	'list_viewer',
	{
		listId: id('list_id')
			.notNull()
			.references(() => list.id, { onDelete: 'cascade' }),
		userId: userRef('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		viaLink: boolean('via_link').default(false).notNull(),
		firstViewedAt: timestamp('first_viewed_at', { fsp: 3 }).defaultNow().notNull(),
		lastViewedAt: timestamp('last_viewed_at', { fsp: 3 }).defaultNow().notNull()
	},
	(t) => [primaryKey({ columns: [t.listId, t.userId] }), index('list_viewer_user_idx').on(t.userId)]
);

// ── Gifting ──────────────────────────────────────────────────────────────────

/** One row per person getting an item. Most items allow one claimer; see item.quantity. */
export const itemClaim = mysqlTable(
	'item_claim',
	{
		itemId: id('item_id')
			.notNull()
			.references(() => item.id, { onDelete: 'cascade' }),
		userId: userRef('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		status: mysqlEnum('status', ['buying', 'bought']).notNull(),
		// For group gifts: how much this person is putting in, in the item's currency.
		amount: decimal('amount', { precision: 10, scale: 2 }),
		// Which list occasion it's for: revealed when that occasion is opened, not by "received from".
		// No FK on purpose: if the occasion (or its list) is deleted, the id dangles and the present
		// stays hidden rather than falling back to "received from" and spoiling the surprise.
		occasionId: id('occasion_id'),
		updatedAt: timestamp('updated_at', { fsp: 3 })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull()
	},
	(t) => [primaryKey({ columns: [t.itemId, t.userId] }), index('item_claim_user_idx').on(t.userId)]
);

/**
 * Something a guest added that isn't on the list, so other guests can see it. Either an idea
 * anyone can claim ("she'd love the matching gloves"), or something the guest already got, which
 * is just an idea they claimed as bought when adding it. Never shown to the owner on the list; a
 * Bought one is revealed in Presents received like a Bought claim (when its occasion is opened,
 * or else when the owner marks "received from" its claimer).
 */
/**
 * Other people a present is also from ("me and my partner"), chosen by whoever is getting it from
 * people who can see the list. It's still one claim: it takes one of the item's quantity and only
 * the claimer can change it. When it's bought, "received from" any of them reveals it to the owner.
 * Goes when the claim does.
 */
export const itemClaimWith = mysqlTable(
	'item_claim_with',
	{
		itemId: id('item_id').notNull(),
		claimerId: userRef('claimer_id').notNull(),
		userId: userRef('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' })
	},
	(t) => [
		primaryKey({ columns: [t.itemId, t.claimerId, t.userId] }),
		index('item_claim_with_user_idx').on(t.userId),
		foreignKey({ name: 'item_claim_with_claim_fk', columns: [t.itemId, t.claimerId], foreignColumns: [itemClaim.itemId, itemClaim.userId] })
			.onDelete('cascade')
			// Deleting an account but keeping its presents moves its claims to a placeholder user.
			.onUpdate('cascade')
	]
);

export const listExtra = mysqlTable(
	'list_extra',
	{
		id: id().primaryKey(),
		listId: id('list_id')
			.notNull()
			.references(() => list.id, { onDelete: 'cascade' }),
		// Who added it. They can rename or remove it while nobody else is getting it.
		userId: userRef('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		title: varchar('title', { length: 200 }).notNull(),
		// What it costs, as the person who added it noted. Only they ever see it, and it counts
		// towards their spending on Presents I'm giving while they're the one getting it.
		price: decimal('price', { precision: 10, scale: 2 }),
		currency: char('currency', { length: 3 }),
		// Who's getting it, if anyone (one claimer, like a normal item), and how far they've got.
		claimerId: userRef('claimer_id').references(() => user.id, { onDelete: 'set null' }),
		status: mysqlEnum('status', ['buying', 'bought']),
		// The claim's occasion. As item_claim.occasion_id: no FK, so a deleted occasion keeps it hidden.
		occasionId: id('occasion_id'),
		createdAt: created()
	},
	(t) => [index('list_extra_list_idx').on(t.listId), index('list_extra_user_idx').on(t.userId)]
);

/**
 * Other people something a guest is getting that isn't on the list is also from, as item_claim_with
 * is for list items. Chosen by its claimer; cleared when they stop getting it.
 */
export const listExtraWith = mysqlTable(
	'list_extra_with',
	{
		extraId: id('extra_id')
			.notNull()
			.references(() => listExtra.id, { onDelete: 'cascade' }),
		userId: userRef('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' })
	},
	(t) => [primaryKey({ columns: [t.extraId, t.userId] }), index('list_extra_with_user_idx').on(t.userId)]
);

/**
 * "About me": what someone tells people choosing presents for them. Shown to anyone who can see
 * one of their lists. The birthday is day and month only ('MM-DD'), so it never gives away an age.
 */
/** When someone last looked at What's new; anything after this shows as new. */
export const activitySeen = mysqlTable('activity_seen', {
	userId: userRef('user_id')
		.primaryKey()
		.references(() => user.id, { onDelete: 'cascade' }),
	seenAt: timestamp('seen_at', { fsp: 3 }).notNull()
});

/** A browser that said yes to notifications (one per device). See server/push.ts. */
export const pushSubscription = mysqlTable(
	'push_subscription',
	{
		id: id().primaryKey(),
		userId: userRef('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		endpoint: text('endpoint').notNull(),
		// sha256 of the endpoint: endpoints can be too long for a unique index.
		endpointHash: char('endpoint_hash', { length: 64 }).notNull(),
		p256dh: varchar('p256dh', { length: 200 }).notNull(),
		auth: varchar('auth', { length: 100 }).notNull(),
		createdAt: created()
	},
	(t) => [uniqueIndex('push_subscription_endpoint_uq').on(t.endpointHash), index('push_subscription_user_idx').on(t.userId)]
);

/** When someone was last sent a "new items" notification, so the hourly round only tells them once. */
export const pushDigest = mysqlTable('push_digest', {
	userId: userRef('user_id')
		.primaryKey()
		.references(() => user.id, { onDelete: 'cascade' }),
	sentAt: timestamp('sent_at', { fsp: 3 }).notNull()
});

export const profileAbout = mysqlTable('profile_about', {
	userId: userRef('user_id')
		.primaryKey()
		.references(() => user.id, { onDelete: 'cascade' }),
	sizes: varchar('sizes', { length: 300 }),
	colours: varchar('colours', { length: 200 }),
	likes: text('likes'),
	avoid: text('avoid'),
	birthday: char('birthday', { length: 5 }),
	updatedAt: timestamp('updated_at', { fsp: 3 })
		.defaultNow()
		.$onUpdate(() => new Date())
		.notNull()
});

/**
 * How much a giver means to spend on one person, for the "Presents I'm giving" page. Private to
 * the giver; the recipient never sees it.
 */
export const giftBudget = mysqlTable(
	'gift_budget',
	{
		userId: userRef('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		recipientId: userRef('recipient_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		amount: decimal('amount', { precision: 10, scale: 2 }).notNull(),
		currency: char('currency', { length: 3 }).notNull(),
		updatedAt: timestamp('updated_at', { fsp: 3 })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull()
	},
	(t) => [primaryKey({ columns: [t.userId, t.recipientId] })]
);

/** "This would be good for X to get for me." */
export const itemSuggestion = mysqlTable('item_suggestion', {
	itemId: id('item_id')
		.primaryKey()
		.references(() => item.id, { onDelete: 'cascade' }),
	userId: userRef('user_id')
		.notNull()
		.references(() => user.id, { onDelete: 'cascade' }),
	createdAt: created()
});

/** Owner has received presents from giver → giver's Bought claims become visible to the owner. */
export const receivedFrom = mysqlTable(
	'received_from',
	{
		ownerId: userRef('owner_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		giverId: userRef('giver_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		createdAt: created()
	},
	(t) => [primaryKey({ columns: [t.ownerId, t.giverId] })]
);

/**
 * People who gave the owner presents but don't have an account (e.g. "Grandma Jo").
 * Owner-defined and private to the owner.
 */
export const giftContact = mysqlTable(
	'gift_contact',
	{
		id: id().primaryKey(),
		ownerId: userRef('owner_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		name: varchar('name', { length: 80 }).notNull(),
		createdAt: created()
	},
	(t) => [uniqueIndex('gift_contact_owner_name_uq').on(t.ownerId, t.name)]
);

/**
 * Presents the owner noted themselves — things a giver gave them that weren't on any list.
 * The giver is either an account (giverId) or one of the owner's contacts (contactId).
 * Private to the owner; givers never see these.
 */
export const receivedGift = mysqlTable(
	'received_gift',
	{
		id: id().primaryKey(),
		ownerId: userRef('owner_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		giverId: userRef('giver_id').references(() => user.id, { onDelete: 'cascade' }),
		contactId: id('contact_id').references(() => giftContact.id, { onDelete: 'cascade' }),
		title: varchar('title', { length: 200 }).notNull(),
		createdAt: created()
	},
	(t) => [
		index('received_gift_owner_giver_idx').on(t.ownerId, t.giverId),
		index('received_gift_contact_idx').on(t.contactId)
	]
);

/**
 * The owner's private correction of who a bought wish was really from
 * ("Mum ticked off the scarf, but Granny bought it"). The claim itself is untouched,
 * so the person who claimed it never sees this. Points at an account or a contact.
 */
export const giftAttribution = mysqlTable(
	'gift_attribution',
	{
		itemId: id('item_id')
			.notNull()
			.references(() => item.id, { onDelete: 'cascade' }),
		// Whose "bought" this corrects: items wanted more than once can have several buyers.
		claimerId: userRef('claimer_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		ownerId: userRef('owner_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		giverId: userRef('giver_id').references(() => user.id, { onDelete: 'cascade' }),
		contactId: id('contact_id').references(() => giftContact.id, { onDelete: 'cascade' }),
		createdAt: created()
	},
	(t) => [primaryKey({ columns: [t.itemId, t.claimerId] })]
);

/**
 * Who the owner has said thank you to. `personId` is an account's user id or a contact's id
 * (they never collide; see server/gifts.ts). Private to the owner. No FK on personId because it
 * can point at either table; rows for a deleted contact are removed with it in deleteContact.
 */
export const giftThanks = mysqlTable(
	'gift_thanks',
	{
		ownerId: userRef('owner_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		personId: varchar('person_id', { length: 36 }).notNull(),
		thankedAt: timestamp('thanked_at', { fsp: 3 }).defaultNow().notNull()
	},
	(t) => [primaryKey({ columns: [t.ownerId, t.personId] })]
);

// ── Groups ───────────────────────────────────────────────────────────────────

/**
 * A group of people (family, friends from school) who can share lists with everyone in it at once.
 * Anyone in it can invite others (by its join link or email); ownerId can rename it, remove people,
 * reset the link and delete it. Members see each other's names, never their email addresses.
 */
export const friendGroup = mysqlTable(
	'friend_group',
	{
		id: id().primaryKey(),
		ownerId: userRef('owner_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		name: varchar('name', { length: 80 }).notNull(),
		joinToken: varchar('join_token', { length: 40 }).notNull().unique(),
		createdAt: created()
	},
	(t) => [index('friend_group_owner_idx').on(t.ownerId)]
);

export const friendGroupMember = mysqlTable(
	'friend_group_member',
	{
		groupId: id('group_id')
			.notNull()
			.references(() => friendGroup.id, { onDelete: 'cascade' }),
		userId: userRef('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		joinedAt: timestamp('joined_at', { fsp: 3 }).defaultNow().notNull()
	},
	(t) => [primaryKey({ columns: [t.groupId, t.userId] }), index('friend_group_member_user_idx').on(t.userId)]
);

/**
 * A list shared with a whole group: everyone in it can see the list, including people who join
 * later. Access is still checked through list_share: each member gets a row tagged with the
 * group, added when they join and removed when they leave (see groups.ts).
 */
export const listGroupShare = mysqlTable(
	'list_group_share',
	{
		listId: id('list_id')
			.notNull()
			.references(() => list.id, { onDelete: 'cascade' }),
		groupId: id('group_id')
			.notNull()
			.references(() => friendGroup.id, { onDelete: 'cascade' }),
		createdAt: created()
	},
	(t) => [primaryKey({ columns: [t.listId, t.groupId] }), index('list_group_share_group_idx').on(t.groupId)]
);

/**
 * Friends are one-way, like contacts: adding someone doesn't need their approval (they can see who added them).
 * Used to pick people quickly, e.g. when inviting to a Secret Santa.
 */
export const friend = mysqlTable(
	'friend',
	{
		userId: userRef('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		friendId: userRef('friend_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		createdAt: created()
	},
	(t) => [primaryKey({ columns: [t.userId, t.friendId] }), index('friend_friend_idx').on(t.friendId)]
);

// ── Secret Santa ─────────────────────────────────────────────────────────────

export const santa = mysqlTable(
	'santa',
	{
		id: id().primaryKey(),
		ownerId: userRef('owner_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		name: varchar('name', { length: 120 }).notNull(),
		description: text('description'),
		priceLimit: decimal('price_limit', { precision: 10, scale: 2 }),
		currency: char('currency', { length: 3 }).default('GBP').notNull(),
		exchangeDate: date('exchange_date', { mode: 'string' }),
		joinToken: varchar('join_token', { length: 40 }).notNull().unique(),
		status: mysqlEnum('status', ['open', 'drawn']).default('open').notNull(),
		// Everyone must give a postal address before names can be drawn; their Santa sees it.
		requireAddress: boolean('require_address').default(false).notNull(),
		// On the organiser's present-opening page: say who each present was from once it's opened.
		revealOnOpen: boolean('reveal_on_open').default(false).notNull(),
		drawnAt: timestamp('drawn_at', { fsp: 3 }),
		createdAt: created()
	},
	(t) => [index('santa_owner_idx').on(t.ownerId)]
);

export const santaMember = mysqlTable(
	'santa_member',
	{
		santaId: id('santa_id')
			.notNull()
			.references(() => santa.id, { onDelete: 'cascade' }),
		userId: userRef('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		// This member's wish list for the exchange (a normal list with santaId set).
		listId: id('list_id').references(() => list.id, { onDelete: 'set null' }),
		// Who this member is buying for. Private to this member.
		assignedToId: userRef('assigned_to_id').references(() => user.id, { onDelete: 'set null' }),
		// Postal address for this exchange. Only ever shown to whoever draws this member, and to the
		// organiser when the organiser typed it in (addressByOrganiser).
		address: text('address'),
		addressByOrganiser: boolean('address_by_organiser').default(false).notNull(),
		joinedAt: timestamp('joined_at', { fsp: 3 }).defaultNow().notNull(),
		// When the member themselves first joined or opened this exchange. Null while the organiser
		// has added them and they haven't signed in and looked yet.
		seenAt: timestamp('seen_at', { fsp: 3 }),
		// When the organiser marked this member's present opened on the present-opening page.
		openedAt: timestamp('opened_at', { fsp: 3 }),
		// This member's present: their Santa marked it sent, and they marked it received. Kept on the
		// recipient's row so the recipient never needs their Santa's id to read or set it.
		giftSentAt: timestamp('gift_sent_at', { fsp: 3 }),
		giftReceivedAt: timestamp('gift_received_at', { fsp: 3 }),
		// The organiser (santa.ownerId) made this member an admin: they can do everything the
		// organiser can except delete the exchange or change who's an admin.
		isAdmin: boolean('is_admin').default(false).notNull()
	},
	(t) => [primaryKey({ columns: [t.santaId, t.userId] }), index('santa_member_user_idx').on(t.userId)]
);

/**
 * People the organiser invited by email or from their friends. They still join themselves through
 * the join link; the row is removed when they join or the organiser cancels it.
 */
export const santaInvite = mysqlTable(
	'santa_invite',
	{
		id: id().primaryKey(),
		santaId: id('santa_id')
			.notNull()
			.references(() => santa.id, { onDelete: 'cascade' }),
		email: varchar('email', { length: 255 }).notNull(),
		// Set when the invite went to someone already on Wrappy (a friend, or a known email).
		userId: userRef('user_id').references(() => user.id, { onDelete: 'cascade' }),
		createdAt: created()
	},
	(t) => [uniqueIndex('santa_invite_santa_email_uq').on(t.santaId, t.email), index('santa_invite_email_idx').on(t.email)]
);

/** Pairs who must not draw each other (applies both ways). */
export const santaExclusion = mysqlTable(
	'santa_exclusion',
	{
		santaId: id('santa_id')
			.notNull()
			.references(() => santa.id, { onDelete: 'cascade' }),
		userA: userRef('user_a')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		userB: userRef('user_b')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' })
	},
	(t) => [primaryKey({ columns: [t.santaId, t.userA, t.userB] })]
);

/**
 * Anonymous notes between a Santa (giver) and the person they drew. One thread per exchange and
 * giver. The recipient only ever reaches it as "my Santa", so the giver's id never goes to them.
 */
export const santaMessage = mysqlTable(
	'santa_message',
	{
		id: id().primaryKey(),
		santaId: id('santa_id')
			.notNull()
			.references(() => santa.id, { onDelete: 'cascade' }),
		giverId: userRef('giver_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		recipientId: userRef('recipient_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		// true = written by the giver (shown to the recipient as "your Secret Santa").
		fromGiver: boolean('from_giver').notNull(),
		body: text('body').notNull(),
		createdAt: created()
	},
	(t) => [index('santa_message_giver_idx').on(t.santaId, t.giverId), index('santa_message_recipient_idx').on(t.santaId, t.recipientId)]
);

// ── Rate limits ──────────────────────────────────────────────────────────────

/** Fixed-window usage counters for our own limits (see server/rateLimit.ts). Shared by every app instance. */
export const rateBucket = mysqlTable('rate_bucket', {
	key: varchar('bucket_key', { length: 191 }).primaryKey(),
	windowStart: bigint('window_start', { mode: 'number' }).notNull(),
	used: int('used').notNull()
});

// ── Emails ───────────────────────────────────────────────────────────────────

/** Which reminder emails someone wants. No row = everything on. */
export const emailPref = mysqlTable('email_pref', {
	userId: userRef('user_id')
		.primaryKey()
		.references(() => user.id, { onDelete: 'cascade' }),
	listReminders: boolean('list_reminders').default(true).notNull(),
	buyingReminders: boolean('buying_reminders').default(true).notNull(),
	santaReminders: boolean('santa_reminders').default(true).notNull(),
	priceAlerts: boolean('price_alerts').default(true).notNull()
});

/**
 * One row per reminder sent, so each is sent once even with several app instances.
 * `subjectKey` names what it was about, e.g. "<listId>:<eventDate>:final".
 */
export const reminderSent = mysqlTable(
	'reminder_sent',
	{
		kind: mysqlEnum('kind', ['list', 'buying', 'santa', 'price']).notNull(),
		subjectKey: varchar('subject_key', { length: 80 }).notNull(),
		userId: userRef('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		sentAt: created()
	},
	(t) => [primaryKey({ columns: [t.kind, t.subjectKey, t.userId] })]
);
