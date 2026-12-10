import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export type LoanStatus = Doc<"loans">["status"];
export type Party = "owner" | "borrower";

// Allowed status changes and who may make each one. Final statuses have no exits.
export const TRANSITIONS: Record<LoanStatus, Partial<Record<LoanStatus, Party>>> = {
  requested: { approved: "owner", declined: "owner", cancelled: "borrower" },
  approved: { returned: "owner" },
  declined: {},
  cancelled: {},
  returned: {},
};

type DateRange = { startDate: string; endDate: string };

export function overlaps(a: DateRange, b: DateRange): boolean {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}

export function isOverdue(loan: Doc<"loans">, today: string): boolean {
  return loan.status === "approved" && loan.endDate < today;
}

export function loansOfTool(ctx: QueryCtx, toolId: Id<"tools">, status: LoanStatus) {
  return ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", status))
    .collect();
}

// On loan from the start of an approved loan until it is marked returned,
// overdue loans included. An approved loan that starts later doesn't block today.
export async function availabilityOf(
  ctx: QueryCtx,
  toolId: Id<"tools">,
  today: string,
): Promise<"available" | "on_loan"> {
  const approved = await loansOfTool(ctx, toolId, "approved");
  return approved.some((loan) => loan.startDate <= today) ? "on_loan" : "available";
}

// The owner hears about new and withdrawn requests; the borrower hears what the owner decided.
const DEFAULT_RECIPIENT: Record<LoanStatus, Party> = {
  requested: "owner",
  cancelled: "owner",
  approved: "borrower",
  declined: "borrower",
  returned: "borrower",
};

// Queues the n8n notification in the same transaction as the status change:
// if the mutation commits, the webhook call is scheduled; if it rolls back,
// nothing is sent. One event per loan and status, so it can't be queued twice.
export async function enqueueNotification(
  ctx: MutationCtx,
  loanId: Id<"loans">,
  loanStatus: LoanStatus,
  recipient: Party = DEFAULT_RECIPIENT[loanStatus],
) {
  const idempotencyKey = `notify:${loanId}:${loanStatus}`;
  const existing = await ctx.db
    .query("automationEvents")
    .withIndex("by_idempotencyKey", (q) => q.eq("idempotencyKey", idempotencyKey))
    .unique();
  if (existing) return;

  const now = Date.now();
  const eventId = await ctx.db.insert("automationEvents", {
    loanId,
    kind: "request_notification",
    idempotencyKey,
    loanStatus,
    recipient,
    status: "queued",
    attempts: 0,
    nextAttemptAt: now,
    updatedAt: now,
  });
  await ctx.scheduler.runAfter(0, internal.automation.sendLoanNotification, { eventId });
}

export async function setLoanStatus(
  ctx: MutationCtx,
  loan: Doc<"loans">,
  status: LoanStatus,
  { recipient }: { recipient?: Party } = {},
) {
  const now = Date.now();
  await ctx.db.patch("loans", loan._id, {
    status,
    ...(status === "approved" || status === "declined" ? { decidedAt: now } : {}),
    ...(status === "returned" ? { returnedAt: now } : {}),
  });
  await enqueueNotification(ctx, loan._id, status, recipient);
}
