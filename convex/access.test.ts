import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { NOON_TODAY, TODAY, setup } from "./testing.helpers";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOON_TODAY);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("public board", () => {
  test("shows only the name and category of tools that are free today", async () => {
    const { t, alice, bob } = await setup();
    const ladder = await alice.mutation(api.tools.create, {
      name: "Ladder",
      category: "hand_tools",
      condition: "fair",
      description: "",
    });
    const loanId = await bob.mutation(api.loans.request, { toolId: ladder, startDate: TODAY, endDate: "2026-03-12" });
    await alice.mutation(api.loans.approve, { loanId });

    const board = await t.query(api.tools.listPublic, {});
    expect(board).toEqual([{ name: "Cordless drill", category: "power_tools" }]);
    expect(Object.keys(board[0]).sort()).toEqual(["category", "name"]);
  });

  test("signed-out visitors get nothing else", async () => {
    const t = convexTest(schema);
    expect(await t.query(api.tools.list, {})).toBeNull();
    expect(await t.query(api.loans.myRequests, {})).toBeNull();
    expect(await t.query(api.users.me, {})).toBeNull();
    await expect(
      t.mutation(api.tools.create, { name: "Saw", category: "hand_tools", condition: "good", description: "" }),
    ).rejects.toThrow("Please sign in first.");
  });
});

describe("listings", () => {
  test("only the owner can edit or delete a listing", async () => {
    const { t, bob, drill } = await setup();
    const edit = { toolId: drill, name: "Mine now", category: "other", condition: "worn", description: "" } as const;
    await expect(bob.mutation(api.tools.update, edit)).rejects.toThrow("You can only edit your own listings.");
    await expect(bob.mutation(api.tools.remove, { toolId: drill })).rejects.toThrow(
      "You can only delete your own listings.",
    );
    expect(await t.query(api.tools.listPublic, {})).toHaveLength(1);
  });

  test("an admin can remove any listing", async () => {
    const { t, admin, drill } = await setup();
    await admin.mutation(api.tools.remove, { toolId: drill });
    expect(await t.query(api.tools.listPublic, {})).toEqual([]);
  });

  test("deleting a listing cancels its open requests and tells the borrower", async () => {
    const { t, alice, bob, drill } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId: drill, startDate: TODAY, endDate: TODAY });
    await alice.mutation(api.tools.remove, { toolId: drill });

    const loan = await t.run((ctx) => ctx.db.get("loans", loanId));
    expect(loan?.status).toBe("cancelled");
    const events = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(events.map((e) => [e.loanStatus, e.recipient])).toContainEqual(["cancelled", "borrower"]);
  });

  test("an owner can't delete a tool that is lent out", async () => {
    const { alice, bob, drill } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId: drill, startDate: TODAY, endDate: TODAY });
    await alice.mutation(api.loans.approve, { loanId });
    await expect(alice.mutation(api.tools.remove, { toolId: drill })).rejects.toThrow("lent out or booked");
  });
});

describe("loans", () => {
  test("each side can only take its own steps", async () => {
    const { alice, bob, carol, drill } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId: drill, startDate: TODAY, endDate: "2026-03-12" });

    await expect(bob.mutation(api.loans.approve, { loanId })).rejects.toThrow("Only the tool's owner can do this.");
    await expect(alice.mutation(api.loans.cancel, { loanId })).rejects.toThrow("Only the borrower can do this.");
    // Someone outside the loan can't even tell it exists.
    await expect(carol.mutation(api.loans.approve, { loanId })).rejects.toThrow("Request not found.");
    await expect(carol.mutation(api.loans.cancel, { loanId })).rejects.toThrow("Request not found.");

    await alice.mutation(api.loans.approve, { loanId });
    await expect(alice.mutation(api.loans.decline, { loanId })).rejects.toThrow("already approved");
    await expect(bob.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(
      "Only the tool's owner can do this.",
    );
    await alice.mutation(api.loans.markReturned, { loanId });
  });

  test("nobody can borrow their own tool", async () => {
    const { alice, drill } = await setup();
    await expect(
      alice.mutation(api.loans.request, { toolId: drill, startDate: TODAY, endDate: TODAY }),
    ).rejects.toThrow("You can't borrow your own tool.");
  });

  test("dates are checked", async () => {
    const { bob, drill } = await setup();
    const ask = (startDate: string, endDate: string) =>
      bob.mutation(api.loans.request, { toolId: drill, startDate, endDate });
    await expect(ask("2026-03-09", "2026-03-11")).rejects.toThrow("can't be in the past");
    await expect(ask("2026-03-12", "2026-03-11")).rejects.toThrow("on or after the start date");
    await expect(ask("2026-03-10", "2026-04-30")).rejects.toThrow("at most 30 days");
    await expect(ask("2026-02-30", "2026-03-11")).rejects.toThrow("valid date");
  });

  test("a tool can't be lent twice for the same days", async () => {
    const { alice, bob, carol, drill } = await setup();
    const bobs = await bob.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-12", endDate: "2026-03-14" });
    const carols = await carol.mutation(api.loans.request, {
      toolId: drill,
      startDate: "2026-03-14",
      endDate: "2026-03-16",
    });
    await alice.mutation(api.loans.approve, { loanId: bobs });

    await expect(alice.mutation(api.loans.approve, { loanId: carols })).rejects.toThrow(
      "already lent this tool for some of these dates",
    );
    await carol.mutation(api.loans.cancel, { loanId: carols });
    await expect(
      carol.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-13", endDate: "2026-03-13" }),
    ).rejects.toThrow("already lent out for some of these dates");
    // The day after Bob's loan is still free.
    await carol.mutation(api.loans.request, { toolId: drill, startDate: "2026-03-15", endDate: "2026-03-16" });
  });

  test("people see only their own loans", async () => {
    const { alice, bob, carol, drill } = await setup();
    await bob.mutation(api.loans.request, { toolId: drill, startDate: TODAY, endDate: TODAY });

    expect(await bob.query(api.loans.myRequests, {})).toHaveLength(1);
    expect(await alice.query(api.loans.incoming, {})).toHaveLength(1);
    expect(await carol.query(api.loans.myRequests, {})).toEqual([]);
    expect(await carol.query(api.loans.incoming, {})).toEqual([]);
  });

  test("every status change queues one notification for the right person", async () => {
    const { t, alice, bob, drill } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId: drill, startDate: TODAY, endDate: TODAY });
    await alice.mutation(api.loans.approve, { loanId });
    await alice.mutation(api.loans.markReturned, { loanId });

    const events = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(events.map((e) => [e.loanStatus, e.recipient, e.status])).toEqual([
      ["requested", "owner", "queued"],
      ["approved", "borrower", "queued"],
      ["returned", "borrower", "queued"],
    ]);
  });
});

describe("admin", () => {
  test("admin-only functions refuse everyone else", async () => {
    const { bob, alice } = await setup();
    const aliceId = (await alice.query(api.users.me, {}))!.id;
    await expect(bob.query(api.users.listForAdmin, {})).rejects.toThrow("Only admins can do this.");
    await expect(bob.query(api.tools.listForAdmin, {})).rejects.toThrow("Only admins can do this.");
    await expect(bob.query(api.loans.listAll, {})).rejects.toThrow("Only admins can do this.");
    await expect(bob.mutation(api.users.setTrustedLender, { userId: aliceId, trusted: true })).rejects.toThrow(
      "Only admins can do this.",
    );
  });

  test("an admin can mark a trusted lender, and everyone sees the badge", async () => {
    const { admin, alice, bob } = await setup();
    const aliceId = (await alice.query(api.users.me, {}))!.id;
    await admin.mutation(api.users.setTrustedLender, { userId: aliceId, trusted: true });

    const tools = await bob.query(api.tools.list, {});
    expect(tools?.[0]).toMatchObject({ ownerName: "Alice", ownerTrusted: true });
    expect(await admin.query(api.loans.listAll, {})).toEqual([]);
  });

  test("signing in again never changes your role", async () => {
    const { admin, bob } = await setup();
    await bob.mutation(api.users.store, {});
    expect((await bob.query(api.users.me, {}))?.role).toBe("user");
    await admin.mutation(api.users.store, {});
    expect((await admin.query(api.users.me, {}))?.role).toBe("admin");
  });

  test("setRole points at the missing email claim, and works once it's there", async () => {
    const { t } = await setup();
    const makeDanAdmin = () => t.mutation(internal.users.setRole, { email: "dan@example.com", role: "admin" });
    await expect(makeDanAdmin()).rejects.toThrow("Sign in to the app once first.");

    // Dan signs in, but the Clerk token has no email claim yet.
    await t.withIdentity({ subject: "dan", name: "Dan" }).mutation(api.users.store, {});
    await expect(makeDanAdmin()).rejects.toThrow("add the email claim to the Clerk session token");

    // The claim is added and Dan signs in again.
    const dan = t.withIdentity({ subject: "dan", name: "Dan", email: "Dan@Example.com" });
    await dan.mutation(api.users.store, {});
    await makeDanAdmin();
    expect((await dan.query(api.users.me, {}))?.role).toBe("admin");
  });
});
