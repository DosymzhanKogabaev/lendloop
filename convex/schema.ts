import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const toolCategory = v.union(
  v.literal("power_tools"),
  v.literal("hand_tools"),
  v.literal("garden"),
  v.literal("kitchen"),
  v.literal("camping"),
  v.literal("cleaning"),
  v.literal("other"),
);

export const toolCondition = v.union(
  v.literal("like_new"),
  v.literal("good"),
  v.literal("fair"),
  v.literal("worn"),
);

export const loanStatus = v.union(
  v.literal("requested"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned"),
);

export const automationKind = v.union(
  v.literal("request_notification"),
  v.literal("overdue_reminder"),
);

export default defineSchema({
  // One row per Clerk user, holding only what the app needs: a display name for
  // the other side of a loan and an email for notifications. No phone, no address.
  // The role is set only through an internal mutation, never from the client.
  users: defineTable({
    tokenIdentifier: v.string(),
    name: v.string(),
    email: v.optional(v.string()),
    role: v.union(v.literal("admin"), v.literal("user")),
    trustedLender: v.boolean(),
  })
    .index("by_token", ["tokenIdentifier"])
    .index("by_email", ["email"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: toolCategory,
    condition: toolCondition,
    description: v.string(),
    // Soft delete: loan history keeps pointing at a real row.
    removedAt: v.optional(v.number()),
    removedBy: v.optional(v.id("users")),
  })
    .index("by_owner", ["ownerId"])
    .index("by_category", ["category"]),

  loans: defineTable({
    toolId: v.id("tools"),
    // Copied from the tool, so an access check needs a single read.
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    // Calendar dates, YYYY-MM-DD.
    startDate: v.string(),
    endDate: v.string(),
    status: loanStatus,
    decidedAt: v.optional(v.number()),
    returnedAt: v.optional(v.number()),
  })
    .index("by_tool_status", ["toolId", "status"])
    .index("by_owner", ["ownerId"])
    .index("by_borrower", ["borrowerId"])
    .index("by_status_endDate", ["status", "endDate"]),

  // Every automation run that touches a loan: what was sent, when, and whether it
  // worked. idempotencyKey makes retries safe: a repeated run updates the same row
  // instead of adding a new one.
  automationEvents: defineTable({
    loanId: v.id("loans"),
    kind: automationKind,
    idempotencyKey: v.string(),
    // Notifications only: the status change being announced and who hears about it.
    loanStatus: v.optional(loanStatus),
    recipient: v.optional(v.union(v.literal("owner"), v.literal("borrower"))),
    status: v.union(v.literal("queued"), v.literal("sent"), v.literal("failed")),
    attempts: v.number(),
    lastError: v.optional(v.string()),
    // When the next delivery attempt is due; cleared once sent or given up.
    nextAttemptAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_idempotencyKey", ["idempotencyKey"])
    .index("by_loan", ["loanId"])
    .index("by_nextAttemptAt", ["nextAttemptAt"]),
});
