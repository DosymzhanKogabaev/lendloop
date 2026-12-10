import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { signedHeaders } from "./lib/hmac";
import { daysBetween } from "./lib/validation";

const MAX_ATTEMPTS = 5;
// Wait before attempts 2..5.
const RETRY_DELAYS_MS = [10_000, 60_000, 5 * 60_000, 30 * 60_000];
const REQUEST_TIMEOUT_MS = 10_000;
// An attempt that was due this long ago and left no trace never ran (e.g. the action crashed).
const STUCK_AFTER_MS = 10 * 60_000;

// ── Loan status notifications: Convex → n8n ──────────────────────────────────

// The webhook body: only what n8n needs to notify one person. The recipient's
// email is the only contact detail; the other party is named, nothing more.
// Returns null when there is nothing to send (already sent, or given up).
export const notificationPayload = internalQuery({
  args: { eventId: v.id("automationEvents") },
  handler: async (ctx, { eventId }) => {
    const event = await ctx.db.get("automationEvents", eventId);
    if (!event || event.kind !== "request_notification") return null;
    if (event.status === "sent" || event.nextAttemptAt === undefined) return null;
    if (!event.loanStatus || !event.recipient) return { error: "The event is missing its status or recipient." };

    const loan = await ctx.db.get("loans", event.loanId);
    if (!loan) return { error: "The loan no longer exists." };
    const [tool, owner, borrower] = await Promise.all([
      ctx.db.get("tools", loan.toolId),
      ctx.db.get("users", loan.ownerId),
      ctx.db.get("users", loan.borrowerId),
    ]);
    const recipient = event.recipient === "owner" ? owner : borrower;
    const otherParty = event.recipient === "owner" ? borrower : owner;
    if (!recipient) return { error: "The recipient no longer exists." };
    // Nothing n8n could do with it, so it isn't sent at all.
    if (!recipient.email) return { error: "The recipient has no email address." };

    return {
      idempotencyKey: event.idempotencyKey,
      payload: {
        eventId: event.idempotencyKey,
        type: "loan.status_changed",
        status: event.loanStatus,
        tool: tool?.name ?? "a tool",
        startDate: loan.startDate,
        endDate: loan.endDate,
        recipient: { role: event.recipient, name: recipient.name, email: recipient.email },
        otherPartyName: otherParty?.name ?? "A neighbor",
      },
    };
  },
});

// Records one delivery attempt. On failure it schedules the next try with
// backoff, in the same transaction, until MAX_ATTEMPTS; after that the event
// stays "failed" and shows up in the app and in the admin view.
export const recordNotificationAttempt = internalMutation({
  args: {
    eventId: v.id("automationEvents"),
    error: v.optional(v.string()),
    // The failure can't be fixed by trying again.
    final: v.optional(v.boolean()),
  },
  handler: async (ctx, { eventId, error, final }) => {
    const event = await ctx.db.get("automationEvents", eventId);
    if (!event || event.status === "sent") return;
    const attempts = event.attempts + 1;
    const now = Date.now();

    if (error === undefined) {
      await ctx.db.patch("automationEvents", eventId, {
        status: "sent",
        attempts,
        lastError: undefined,
        nextAttemptAt: undefined,
        updatedAt: now,
      });
      return;
    }

    const delay = !final && attempts < MAX_ATTEMPTS ? RETRY_DELAYS_MS[attempts - 1] : undefined;
    await ctx.db.patch("automationEvents", eventId, {
      status: "failed",
      attempts,
      lastError: error.slice(0, 500),
      nextAttemptAt: delay === undefined ? undefined : now + delay,
      updatedAt: now,
    });
    if (delay !== undefined) {
      await ctx.scheduler.runAfter(delay, internal.automation.sendLoanNotification, { eventId });
    }
  },
});

export const sendLoanNotification = internalAction({
  args: { eventId: v.id("automationEvents") },
  handler: async (ctx, { eventId }) => {
    const data = await ctx.runQuery(internal.automation.notificationPayload, { eventId });
    if (data === null) return;
    if ("error" in data) {
      await ctx.runMutation(internal.automation.recordNotificationAttempt, {
        eventId,
        error: data.error,
        final: true,
      });
      return;
    }

    const url = process.env.N8N_LOAN_EVENTS_URL;
    const secret = process.env.CONVEX_TO_N8N_SECRET;
    let error: string | undefined;

    if (!url || !secret) {
      error = "The n8n webhook isn't configured (N8N_LOAN_EVENTS_URL, CONVEX_TO_N8N_SECRET).";
    } else {
      const body = JSON.stringify(data.payload);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": data.idempotencyKey,
            ...(await signedHeaders(secret, body)),
          },
          body,
          signal: controller.signal,
        });
        if (!res.ok) error = `n8n responded with HTTP ${res.status}.`;
      } catch (e) {
        error = controller.signal.aborted
          ? `n8n didn't answer within ${REQUEST_TIMEOUT_MS / 1000}s.`
          : e instanceof Error
            ? e.message
            : String(e);
      } finally {
        clearTimeout(timer);
      }
    }

    await ctx.runMutation(internal.automation.recordNotificationAttempt, { eventId, error });
  },
});

// Safety net, run by a cron. Scheduled actions run at most once: if one crashes
// before recording its result, the event would wait forever. Anything overdue by
// STUCK_AFTER_MS is sent again (n8n drops duplicates by eventId), and the lost
// attempt still counts towards MAX_ATTEMPTS.
export const retryStuck = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const stuck = await ctx.db
      .query("automationEvents")
      .withIndex("by_nextAttemptAt", (q) => q.gte("nextAttemptAt", 0).lt("nextAttemptAt", now - STUCK_AFTER_MS))
      .take(50);
    for (const event of stuck) {
      if (event.kind !== "request_notification" || event.status === "sent") continue;
      const attempts = event.attempts + 1;
      if (attempts >= MAX_ATTEMPTS) {
        await ctx.db.patch("automationEvents", event._id, {
          status: "failed",
          attempts,
          lastError: "Delivery attempts never completed.",
          nextAttemptAt: undefined,
          updatedAt: now,
        });
        continue;
      }
      await ctx.db.patch("automationEvents", event._id, { attempts, nextAttemptAt: now, updatedAt: now });
      await ctx.scheduler.runAfter(0, internal.automation.sendLoanNotification, { eventId: event._id });
    }
  },
});

// ── Overdue reminders: n8n → Convex ──────────────────────────────────────────

// Loans that should have come back before `today`. A loan already reminded
// today is skipped, so a re-run of the daily job doesn't remind twice.
export const overdueLoans = internalQuery({
  args: { today: v.string() },
  handler: async (ctx, { today }) => {
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_endDate", (q) => q.eq("status", "approved").lt("endDate", today))
      .collect();

    const due = [];
    for (const loan of loans) {
      const reminderKey = `reminder:${loan._id}:${today}`;
      const existing = await ctx.db
        .query("automationEvents")
        .withIndex("by_idempotencyKey", (q) => q.eq("idempotencyKey", reminderKey))
        .unique();
      if (existing?.status === "sent") continue;

      const [tool, borrower] = await Promise.all([
        ctx.db.get("tools", loan.toolId),
        ctx.db.get("users", loan.borrowerId),
      ]);
      due.push({
        reminderKey,
        tool: tool?.name ?? "a tool",
        endDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, today),
        borrower: { name: borrower?.name ?? "Neighbor", email: borrower?.email ?? null },
      });
    }
    return due;
  },
});

// Write-back from n8n. Keyed by reminderKey (loan + day): a retried call
// updates the same row instead of adding a second one, and "sent" is final.
export const recordReminder = internalMutation({
  args: {
    reminderKey: v.string(),
    status: v.union(v.literal("sent"), v.literal("failed")),
    error: v.optional(v.string()),
  },
  handler: async (ctx, { reminderKey, status, error }) => {
    const loanId = ctx.db.normalizeId("loans", reminderKey.split(":")[1] ?? "");
    const loan = loanId ? await ctx.db.get("loans", loanId) : null;
    if (!loanId || !loan) return { found: false, duplicate: false };

    const lastError = status === "failed" ? (error ?? "Unknown error").slice(0, 500) : undefined;
    const now = Date.now();
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_idempotencyKey", (q) => q.eq("idempotencyKey", reminderKey))
      .unique();

    if (existing) {
      if (existing.status !== "sent") {
        await ctx.db.patch("automationEvents", existing._id, {
          status,
          attempts: existing.attempts + 1,
          lastError,
          updatedAt: now,
        });
      }
      return { found: true, duplicate: true };
    }

    await ctx.db.insert("automationEvents", {
      loanId,
      kind: "overdue_reminder",
      idempotencyKey: reminderKey,
      status,
      attempts: 1,
      lastError,
      updatedAt: now,
    });
    return { found: true, duplicate: false };
  },
});
