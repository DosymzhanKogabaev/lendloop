import type { Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { addDaysUtc, todayUtc } from "./lib/validation";

// Demo neighbors for trying LendLoop on your own: a few tools and loans in
// different states, including one overdue. Nobody can sign in as them; their emails use the
// reserved example.com domain. Internal, so only the CLI or the dashboard can run it.
//   npx convex run seed:demo     add the demo data (skipped if it's already there)
//   npx convex run seed:clear    remove it again
const DEMO_ISSUER = "https://demo.lendloop.test";

const PEOPLE = [
  { key: "alice", name: "Alice Novak", trustedLender: true },
  { key: "bob", name: "Bob Tanaka", trustedLender: false },
  { key: "carol", name: "Carol Diaz", trustedLender: false },
] as const;

type Key = (typeof PEOPLE)[number]["key"];

const TOOLS = [
  { key: "drill", owner: "alice", name: "Cordless drill", category: "power_tools", condition: "good", description: "18V, two batteries and a charger. Bits not included." },
  { key: "ladder", owner: "alice", name: "Extension ladder", category: "hand_tools", condition: "fair", description: "Reaches about 6 m. Heavy, so bring a friend." },
  { key: "tent", owner: "alice", name: "Four-person tent", category: "camping", condition: "like_new", description: "" },
  { key: "trimmer", owner: "bob", name: "Hedge trimmer", category: "garden", condition: "good", description: "Electric, with a 10 m extension cord." },
  { key: "washer", owner: "bob", name: "Pressure washer", category: "cleaning", condition: "good", description: "" },
  { key: "mixer", owner: "carol", name: "Stand mixer", category: "kitchen", condition: "like_new", description: "Comes with the dough hook and whisk." },
] as const;

async function demoUsers(ctx: MutationCtx) {
  const users = await ctx.db.query("users").collect();
  return users.filter((user) => user.tokenIdentifier.startsWith(`${DEMO_ISSUER}|`));
}

export const demo = internalMutation({
  args: {},
  handler: async (ctx) => {
    if ((await demoUsers(ctx)).length > 0) return "Demo data is already there.";

    const users = {} as Record<Key, Id<"users">>;
    for (const person of PEOPLE) {
      users[person.key] = await ctx.db.insert("users", {
        tokenIdentifier: `${DEMO_ISSUER}|${person.key}`,
        name: person.name,
        email: `${person.key}@example.com`,
        role: "user",
        trustedLender: person.trustedLender,
      });
    }

    const tools = {} as Record<(typeof TOOLS)[number]["key"], Id<"tools">>;
    for (const tool of TOOLS) {
      tools[tool.key] = await ctx.db.insert("tools", {
        ownerId: users[tool.owner],
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
      });
    }

    // Inserted directly, so no notifications go out for them.
    const today = todayUtc();
    const now = Date.now();
    const day = (offset: number) => addDaysUtc(today, offset);
    const loans = [
      { tool: "ladder", owner: "alice", borrower: "bob", start: -7, end: -2, status: "approved" },
      { tool: "tent", owner: "alice", borrower: "carol", start: 0, end: 3, status: "approved" },
      { tool: "trimmer", owner: "bob", borrower: "carol", start: 2, end: 4, status: "requested" },
      { tool: "mixer", owner: "carol", borrower: "alice", start: -10, end: -8, status: "returned" },
      { tool: "washer", owner: "bob", borrower: "alice", start: 5, end: 6, status: "declined" },
    ] as const;
    for (const loan of loans) {
      await ctx.db.insert("loans", {
        toolId: tools[loan.tool],
        ownerId: users[loan.owner],
        borrowerId: users[loan.borrower],
        startDate: day(loan.start),
        endDate: day(loan.end),
        status: loan.status,
        ...(loan.status !== "requested" ? { decidedAt: now } : {}),
        ...(loan.status === "returned" ? { returnedAt: now } : {}),
      });
    }
    return `Added ${PEOPLE.length} neighbors, ${TOOLS.length} tools and ${loans.length} loans.`;
  },
});

export const clear = internalMutation({
  args: {},
  handler: async (ctx) => {
    const ids = new Set((await demoUsers(ctx)).map((user) => user._id));
    const loans = (await ctx.db.query("loans").collect()).filter(
      (loan) => ids.has(loan.ownerId) || ids.has(loan.borrowerId),
    );
    for (const loan of loans) {
      const events = await ctx.db
        .query("automationEvents")
        .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
        .collect();
      for (const event of events) await ctx.db.delete("automationEvents", event._id);
      await ctx.db.delete("loans", loan._id);
    }
    const tools = (await ctx.db.query("tools").collect()).filter((tool) => ids.has(tool.ownerId));
    for (const tool of tools) await ctx.db.delete("tools", tool._id);
    for (const id of ids) await ctx.db.delete("users", id);
    return `Removed ${ids.size} neighbors, ${tools.length} tools and ${loans.length} loans.`;
  },
});
