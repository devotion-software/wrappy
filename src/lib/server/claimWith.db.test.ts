import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "./db";
import { itemClaim, itemClaimWith, user } from "./db/schema";
import { claimActions, coGiverOptions } from "./claims";
import { addFriend, friendsOf } from "./friends";
import { loadListItems } from "./lists";
import { allReceived } from "./gifts";
import { loadGiving } from "./giving";
import { deleteAccount } from "./account";
import {
  claim,
  createItem,
  createList,
  createUser,
  markReceived,
  share,
  type TestUser,
} from "../../../tests/helpers/fixtures";
import { fakeEvent, outcome } from "../../../tests/helpers/event";

const setWith = (
  who: TestUser,
  listId: string,
  itemId: string,
  userId: string[],
) =>
  outcome(() =>
    claimActions.setWith(
      fakeEvent({
        user: who,
        params: { id: listId },
        form: { itemId, userId },
      }),
    ),
  );

const withOf = async (itemId: string) =>
  (
    await db
      .select({ userId: itemClaimWith.userId })
      .from(itemClaimWith)
      .where(eq(itemClaimWith.itemId, itemId))
  ).map((r) => r.userId);

async function setup() {
  const [owner, sam, alex, stranger] = [
    await createUser({ name: "Owner" }),
    await createUser({ name: "Sam" }),
    await createUser({ name: "Alex" }),
    await createUser({ name: "Zed" }),
  ];
  const l = await createList(owner);
  await share(l, sam);
  await share(l, alex);
  const it = await createItem(owner, {}, { lists: [l] });
  return { owner, sam, alex, stranger, l, it };
}

describe("presents from more than one person", () => {
  it("offers people who can see the list, never the owner, yourself or strangers", async () => {
    const { owner, sam, alex, stranger, l } = await setup();
    await addFriend(sam.id, stranger.id);
    const ids = (await coGiverOptions(l, sam.id)).map((p) => p.id);
    expect(ids).toContain(alex.id);
    expect(ids).not.toContain(owner.id);
    expect(ids).not.toContain(sam.id);
    expect(ids).not.toContain(stranger.id);
  });

  it("lets the claimer say who else it is from, and change it", async () => {
    const { sam, alex, stranger, l, it } = await setup();
    expect(await setWith(sam, l.id, it.id, [alex.id])).toMatchObject({
      kind: "fail",
    });
    await claim(it, sam);
    expect(await setWith(sam, l.id, it.id, [stranger.id])).toMatchObject({
      kind: "fail",
    });
    expect(await setWith(sam, l.id, it.id, [alex.id])).toMatchObject({
      kind: "ok",
    });
    expect(await withOf(it.id)).toEqual([alex.id]);
    expect(await setWith(sam, l.id, it.id, [])).toMatchObject({ kind: "ok" });
    expect(await withOf(it.id)).toEqual([]);
  });

  it("goes when the claim does", async () => {
    const { sam, alex, l, it } = await setup();
    await claim(it, sam);
    await setWith(sam, l.id, it.id, [alex.id]);
    await outcome(() =>
      claimActions.unclaim(
        fakeEvent({ user: sam, params: { id: l.id }, form: { itemId: it.id } }),
      ),
    );
    expect(await withOf(it.id)).toEqual([]);
  });

  it("tells co-givers, and reveals it to the owner when any of them is received from", async () => {
    const { owner, sam, alex, l, it } = await setup();
    await claim(it, sam, "bought");
    await setWith(sam, l.id, it.id, [alex.id]);

    const [forAlex] = await loadListItems(l, alex.id);
    expect(forAlex.claims.others).toEqual([
      { status: "bought", byName: "Sam", withYou: true, occasionId: null },
    ]);
    const giving = await loadGiving({ id: alex.id, email: alex.email });
    expect(giving[0].groups[0].presents[0]).toMatchObject({
      by: "Sam",
      cost: null,
      given: false,
    });

    expect((await loadListItems(l, owner.id))[0].claims.others).toEqual([]);
    await markReceived(owner, alex);
    expect((await loadListItems(l, owner.id))[0].claims.others).toEqual([
      { status: "bought", byName: "Sam & Alex" },
    ]);
    const { fromLists } = await allReceived(owner.id);
    expect(fromLists).toMatchObject([
      { giverId: sam.id, alsoFrom: [{ id: alex.id, name: "Alex" }] },
    ]);
    expect(
      (await loadGiving({ id: sam.id, email: sam.email }))[0].groups[0]
        .presents[0],
    ).toMatchObject({ with: ["Alex"], given: true });
  });

  it("keeps who else it is from when the claimer deletes their account but keeps their presents", async () => {
    const { sam, alex, l, it } = await setup();
    await claim(it, sam, "bought");
    await setWith(sam, l.id, it.id, [alex.id]);
    await deleteAccount({ id: sam.id, email: sam.email }, true);
    expect(await withOf(it.id)).toEqual([alex.id]);
    const [c] = await db
      .select()
      .from(itemClaim)
      .where(eq(itemClaim.itemId, it.id));
    const [ghost] = await db
      .select()
      .from(user)
      .where(and(eq(user.id, c.userId)));
    expect(ghost.id).not.toBe(sam.id);
  });
});

describe("friendsOf", () => {
  it("lists who has added me, and whether I added them back", async () => {
    const [me, a, b] = [
      await createUser({ name: "Me" }),
      await createUser({ name: "Ann" }),
      await createUser({ name: "Bob" }),
    ];
    await addFriend(a.id, me.id);
    await addFriend(b.id, me.id);
    await addFriend(me.id, b.id);
    expect((await friendsOf(me.id)).map((f) => [f.name, f.isFriend])).toEqual([
      ["Ann", false],
      ["Bob", true],
    ]);
  });
});
