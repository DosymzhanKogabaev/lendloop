import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { getCurrentUser, requireAdmin, requireUser } from "./lib/auth";
import {
  enqueueNotification,
  isOverdue,
  loansOfTool,
  overlaps,
  setLoanStatus,
  TRANSITIONS,
  type LoanStatus,
} from "./lib/loans";
import { daysBetween, MAX_LOAN_DAYS, parseDate, todayUtc } from "./lib/validation";

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get("tools", args.toolId);
    if (!tool || tool.removedAt !== undefined) throw new ConvexError("This listing no longer exists.");
    if (tool.ownerId === me._id) throw new ConvexError("You can't borrow your own tool.");

    const startDate = parseDate(args.startDate, "Start date");
    const endDate = parseDate(args.endDate, "End date");
    if (startDate < todayUtc()) throw new ConvexError("The start date can't be in the past.");
    if (endDate < startDate) throw new ConvexError("The end date must be on or after the start date.");
    if (daysBetween(startDate, endDate) + 1 > MAX_LOAN_DAYS) {
      throw new ConvexError(`A loan can last at most ${MAX_LOAN_DAYS} days.`);
    }

    // One open request per tool and borrower, so owners don't get spammed.
    const open = await loansOfTool(ctx, tool._id, "requested");
    if (open.some((loan) => loan.borrowerId === me._id)) {
      throw new ConvexError("You already have an open request for this tool.");
    }
    const approved = await loansOfTool(ctx, tool._id, "approved");
    if (approved.some((loan) => overlaps(loan, { startDate, endDate }))) {
      throw new ConvexError("The tool is already lent out for some of these dates.");
    }

    const loanId = await ctx.db.insert("loans", {
      toolId: tool._id,
      ownerId: tool.ownerId,
      borrowerId: me._id,
      startDate,
      endDate,
      status: "requested",
    });
    await enqueueNotification(ctx, loanId, "requested");
    return loanId;
  },
});

// Loads a loan for a status change and checks the caller may make it.
// A loan the caller isn't part of looks the same as one that doesn't exist.
async function loanForTransition(ctx: MutationCtx, loanId: Id<"loans">, next: LoanStatus) {
  const me = await requireUser(ctx);
  const loan = await ctx.db.get("loans", loanId);
  if (!loan || (loan.ownerId !== me._id && loan.borrowerId !== me._id)) {
    throw new ConvexError("Request not found.");
  }
  const actor = TRANSITIONS[loan.status][next];
  if (!actor) throw new ConvexError(`This request is already ${loan.status}.`);
  const actorId = actor === "owner" ? loan.ownerId : loan.borrowerId;
  if (actorId !== me._id) {
    throw new ConvexError(actor === "owner" ? "Only the tool's owner can do this." : "Only the borrower can do this.");
  }
  return loan;
}

export const approve = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await loanForTransition(ctx, loanId, "approved");
    const tool = await ctx.db.get("tools", loan.toolId);
    if (!tool || tool.removedAt !== undefined) throw new ConvexError("This listing no longer exists.");
    // Mutations are transactional, so two approvals can't both pass this check.
    const approved = await loansOfTool(ctx, loan.toolId, "approved");
    if (approved.some((other) => overlaps(other, loan))) {
      throw new ConvexError("You've already lent this tool for some of these dates.");
    }
    await setLoanStatus(ctx, loan, "approved");
  },
});

export const decline = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    await setLoanStatus(ctx, await loanForTransition(ctx, loanId, "declined"), "declined");
  },
});

export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    await setLoanStatus(ctx, await loanForTransition(ctx, loanId, "cancelled"), "cancelled");
  },
});

// The owner confirms the tool came back.
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    await setLoanStatus(ctx, await loanForTransition(ctx, loanId, "returned"), "returned");
  },
});

async function describeLoan(ctx: QueryCtx, loan: Doc<"loans">, today: string, withErrors = false) {
  const [tool, owner, borrower, events] = await Promise.all([
    ctx.db.get("tools", loan.toolId),
    ctx.db.get("users", loan.ownerId),
    ctx.db.get("users", loan.borrowerId),
    ctx.db
      .query("automationEvents")
      .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
      .order("desc")
      .take(5),
  ]);
  return {
    id: loan._id,
    toolName: tool?.name ?? "Unknown tool",
    toolRemoved: !tool || tool.removedAt !== undefined,
    ownerName: owner?.name ?? "Unknown",
    borrowerName: borrower?.name ?? "Unknown",
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    overdue: isOverdue(loan, today),
    requestedAt: loan._creationTime,
    activity: events.map((e) => ({
      id: e._id,
      kind: e.kind,
      loanStatus: e.loanStatus ?? null,
      recipient: e.recipient ?? null,
      status: e.status,
      attempts: e.attempts,
      retrying: e.status === "failed" && e.nextAttemptAt !== undefined,
      at: e.updatedAt,
      error: withErrors ? (e.lastError ?? null) : null,
    })),
  };
}

export type LoanView = Awaited<ReturnType<typeof describeLoan>>;

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me) return null;
    const today = todayUtc();
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .order("desc")
      .collect();
    return await Promise.all(loans.map((loan) => describeLoan(ctx, loan, today)));
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me) return null;
    const today = todayUtc();
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .collect();
    return await Promise.all(loans.map((loan) => describeLoan(ctx, loan, today)));
  },
});

export const listAll = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const today = todayUtc();
    const loans = await ctx.db.query("loans").order("desc").collect();
    return await Promise.all(loans.map((loan) => describeLoan(ctx, loan, today, true)));
  },
});
