import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { getCurrentUser, requireAdmin, requireUser } from "./lib/auth";
import { availabilityOf, loansOfTool, setLoanStatus } from "./lib/loans";
import { cleanText, todayUtc } from "./lib/validation";
import { toolCategory, toolCondition } from "./schema";

const NAME_MAX = 80;
const DESCRIPTION_MAX = 500;

const toolFields = {
  name: v.string(),
  category: toolCategory,
  condition: toolCondition,
  description: v.string(),
};

function cleanFields(fields: { name: string; description: string }) {
  return {
    name: cleanText(fields.name, "Name", NAME_MAX),
    description: cleanText(fields.description, "Description", DESCRIPTION_MAX, { required: false }),
  };
}

async function loadListedTool(ctx: MutationCtx, toolId: Id<"tools">): Promise<Doc<"tools">> {
  const tool = await ctx.db.get("tools", toolId);
  if (!tool || tool.removedAt !== undefined) throw new ConvexError("This listing no longer exists.");
  return tool;
}

// Public board, no sign-in needed. Returns only the name and category of tools
// that are free today: no owner, no description, nothing about loans.
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const today = todayUtc();
    const tools = await ctx.db.query("tools").collect();
    const available = [];
    for (const tool of tools) {
      if (tool.removedAt !== undefined) continue;
      if ((await availabilityOf(ctx, tool._id, today)) !== "available") continue;
      available.push({ name: tool.name, category: tool.category });
    }
    return available.sort((a, b) => a.name.localeCompare(b.name));
  },
});

// All listed tools with availability, for signed-in users.
export const list = query({
  args: { category: v.optional(toolCategory) },
  handler: async (ctx, { category }) => {
    const me = await getCurrentUser(ctx);
    if (!me) return null;
    const today = todayUtc();
    const tools = category
      ? await ctx.db.query("tools").withIndex("by_category", (q) => q.eq("category", category)).collect()
      : await ctx.db.query("tools").collect();

    const rows = [];
    for (const tool of tools) {
      if (tool.removedAt !== undefined) continue;
      const owner = await ctx.db.get("users", tool.ownerId);
      rows.push({
        id: tool._id,
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
        ownerName: owner?.name ?? "Unknown",
        ownerTrusted: owner?.trustedLender ?? false,
        isMine: tool.ownerId === me._id,
        availability: await availabilityOf(ctx, tool._id, today),
      });
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  },
});

export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me) return null;
    const today = todayUtc();
    const tools = await ctx.db.query("tools").withIndex("by_owner", (q) => q.eq("ownerId", me._id)).collect();

    const rows = [];
    for (const tool of tools) {
      if (tool.removedAt !== undefined) continue;
      rows.push({
        id: tool._id,
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
        availability: await availabilityOf(ctx, tool._id, today),
        pendingRequests: (await loansOfTool(ctx, tool._id, "requested")).length,
      });
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  },
});

export const listForAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const tools = await ctx.db.query("tools").collect();
    const rows = [];
    for (const tool of tools) {
      if (tool.removedAt !== undefined) continue;
      const owner = await ctx.db.get("users", tool.ownerId);
      rows.push({
        id: tool._id,
        name: tool.name,
        category: tool.category,
        ownerName: owner?.name ?? "Unknown",
        ownerTrusted: owner?.trustedLender ?? false,
      });
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  },
});

export const create = mutation({
  args: toolFields,
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    return await ctx.db.insert("tools", {
      ownerId: me._id,
      category: args.category,
      condition: args.condition,
      ...cleanFields(args),
    });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields },
  handler: async (ctx, { toolId, ...args }) => {
    const me = await requireUser(ctx);
    const tool = await loadListedTool(ctx, toolId);
    if (tool.ownerId !== me._id) throw new ConvexError("You can only edit your own listings.");
    await ctx.db.patch("tools", toolId, {
      category: args.category,
      condition: args.condition,
      ...cleanFields(args),
    });
  },
});

// Owners delete their own listings; admins can remove any listing.
// It's a soft delete, so past loans still point at a real tool.
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireUser(ctx);
    const tool = await loadListedTool(ctx, toolId);
    const isAdmin = me.role === "admin";
    if (tool.ownerId !== me._id && !isAdmin) {
      throw new ConvexError("You can only delete your own listings.");
    }
    // An owner can't make a lent tool disappear; an admin may (moderation).
    if (!isAdmin && (await loansOfTool(ctx, toolId, "approved")).length > 0) {
      throw new ConvexError("This tool is lent out or booked. Mark the loan returned first.");
    }

    await ctx.db.patch("tools", toolId, { removedAt: Date.now(), removedBy: me._id });

    // Open requests can no longer be granted: cancel them and tell the borrowers.
    for (const loan of await loansOfTool(ctx, toolId, "requested")) {
      await setLoanStatus(ctx, loan, "cancelled", { recipient: "borrower" });
    }
  },
});
