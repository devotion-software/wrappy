/**
 * The single place that decides what a viewer may learn about an item's claim.
 *
 * Rules (see Duet "Allow other users to mark items as bought or not…"):
 *  - The list owner NEVER sees a claim unless it is "bought" AND revealed: a claim for one of
 *    the list's occasions is revealed when the owner opens that occasion; any other claim when
 *    the owner marks "received from" its claimer. "Buying" is never revealed.
 *  - The claimer sees their own claim.
 *  - A present can also be from other people (item_claim_with). It's revealed to the owner when
 *    any of them is marked "received from", and is shown as from all of them. They're told it's
 *    from them too.
 *  - Everyone else sees that the item is taken, with the claimer's name only when
 *    the claimer can also see the list being viewed.
 *
 * Every server load that returns items must pass claims through this function, so
 * claim data never reaches the owner's browser.
 */

import { joinNames } from '#lib/format';

export type ClaimStatus = 'buying' | 'bought';

export interface RawClaim {
	userId: string;
	status: ClaimStatus;
	/** Claimer's display name. */
	name: string;
	/** Group gifts: how much they're chipping in. */
	amount?: string | null;
	/** The occasion (list_occasion) it's for, if the list has any. */
	occasionId?: string | null;
	/** Who else it's from (item_claim_with). */
	with?: { id: string; name: string }[];
}

/**
 * Has the owner revealed this bought present? Occasion presents wait for their occasion to be
 * opened, so "received from" Mum after a birthday doesn't spoil what she got for Christmas.
 */
export function revealedToOwner(
	g: { userId: string; occasionId?: string | null; withIds?: readonly string[] },
	revealedGiverIds: ReadonlySet<string>,
	openedOccasionIds: ReadonlySet<string>
): boolean {
	if (g.occasionId) return openedOccasionIds.has(g.occasionId);
	return revealedGiverIds.has(g.userId) || (g.withIds ?? []).some((id) => revealedGiverIds.has(id));
}

/** What decides whether an item can take more claims. */
export interface ClaimTarget {
	quantity: number | null;
	groupGift: boolean;
	price: string | null;
}

/** Money as whole pence/cents, so sums don't drift. */
export const toCents = (v: string | null | undefined) => Math.round(Number(v ?? 0) * 100);
export const fromCents = (c: number) => (c / 100).toFixed(2);

/** Total chipped in towards a group gift, in cents. */
export function pledgedCents(claims: { amount?: string | null }[]): number {
	return claims.reduce((n, c) => n + toCents(c.amount), 0);
}

/**
 * No one else can claim it: every one wanted is claimed, or a group gift's price is covered.
 * A group gift with no price is never full.
 */
export function isFull(target: ClaimTarget, claims: { amount?: string | null }[]): boolean {
	if (target.groupGift) return target.price !== null && pledgedCents(claims) >= toCents(target.price);
	return target.quantity !== null && claims.length >= target.quantity;
}

export interface ClaimContext {
	viewerId: string | null;
	ownerId: string;
	/** Givers the owner has marked as "received from". */
	revealedGiverIds: ReadonlySet<string>;
	/** Occasions the owner has opened. */
	openedOccasionIds?: ReadonlySet<string>;
	/** Whether the claimer can see the list currently being viewed. */
	claimerCanSeeList: boolean;
	/** Which of the claim's co-givers can see the list (so may be named to guests). */
	withCanSee?: ReadonlySet<string>;
}

export type ClaimView =
	| { status: ClaimStatus; mine: true; byName: null }
	| { status: ClaimStatus; mine: false; byName: string | null; withYou?: true }
	| null;

export function viewClaim(claim: RawClaim | null | undefined, ctx: ClaimContext): ClaimView {
	if (!claim) return null;

	const co = claim.with ?? [];
	if (ctx.viewerId === ctx.ownerId) {
		const g = { userId: claim.userId, occasionId: claim.occasionId, withIds: co.map((w) => w.id) };
		if (claim.status === 'bought' && revealedToOwner(g, ctx.revealedGiverIds, ctx.openedOccasionIds ?? new Set())) {
			return { status: 'bought', mine: false, byName: joinNames([claim.name, ...co.map((w) => w.name)]) };
		}
		return null;
	}

	if (ctx.viewerId && ctx.viewerId === claim.userId) {
		return { status: claim.status, mine: true, byName: null };
	}

	// It's from them too: they know who's getting it, and who else it's from.
	if (ctx.viewerId && co.some((w) => w.id === ctx.viewerId)) {
		const names = [claim.name, ...co.filter((w) => w.id !== ctx.viewerId).map((w) => w.name)];
		return { status: claim.status, mine: false, byName: joinNames(names), withYou: true };
	}

	if (!ctx.claimerCanSeeList) return { status: claim.status, mine: false, byName: null };
	const named = co.filter((w) => ctx.withCanSee?.has(w.id)).map((w) => w.name);
	return { status: claim.status, mine: false, byName: joinNames([claim.name, ...named]) };
}

/** Everything a viewer may know about who's getting an item (it can be wanted more than once). */
export interface ItemClaims {
	/** The viewer's own claim (with what they're chipping in, for a group gift). */
	mine: { status: ClaimStatus; amount?: string | null; occasionId: string | null; with: { id: string; name: string }[] } | null;
	/**
	 * Other people's claims the viewer is allowed to know about (each passed through viewClaim),
	 * with the occasion they're for (guests only).
	 */
	others: {
		status: ClaimStatus;
		byName: string | null;
		amount?: string | null;
		occasionId?: string | null;
		/** The viewer is one of the people it's also from. */
		withYou?: true;
	}[];
	/** How many the owner wants; null means any number. */
	quantity: number | null;
	/**
	 * No one else can claim it. Never true for the owner, so a full item can't give away
	 * that it has been claimed.
	 */
	full: boolean;
	/**
	 * Group gifts: the price to reach and (for guests only) how much is chipped in so far.
	 * The owner gets `pledged: null` and never sees anyone's amount.
	 */
	group: { target: string; pledged: string | null } | null;
}

/**
 * Summarise an item's claims for one viewer. `contextFor` gives each claim's context (whether
 * that claimer can see the list); the owner/claimer rules all live in viewClaim.
 */
export function summariseClaims(
	claims: RawClaim[],
	target: ClaimTarget,
	isOwner: boolean,
	contextFor: (claim: RawClaim) => ClaimContext
): ItemClaims {
	let mine: ItemClaims['mine'] = null;
	const others: ItemClaims['others'] = [];
	const group = target.groupGift && target.price !== null;
	for (const c of claims) {
		const v = viewClaim(c, contextFor(c));
		if (!v) continue;
		// Amounts are for fellow givers only, never the owner.
		const amount = group && !isOwner ? (c.amount ?? null) : undefined;
		if (v.mine)
			mine = { status: v.status, occasionId: c.occasionId ?? null, with: c.with ?? [], ...(amount !== undefined ? { amount } : {}) };
		else
			others.push({
				status: v.status,
				byName: v.byName,
				...(v.withYou ? { withYou: true as const } : {}),
				...(amount !== undefined ? { amount } : {}),
				// Fellow guests see which occasion it's for; the owner doesn't need it.
				...(isOwner ? {} : { occasionId: c.occasionId ?? null })
			});
	}
	return {
		mine,
		others,
		quantity: target.quantity,
		full: !isOwner && isFull(target, claims),
		group: group ? { target: target.price!, pledged: isOwner ? null : fromCents(pledgedCents(claims)) } : null
	};
}
