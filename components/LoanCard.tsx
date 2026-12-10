"use client";

import { useMutation } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { LoanView } from "@/convex/loans";
import { useNow } from "@/hooks/useNow";
import { errorMessage } from "@/lib/errors";
import { formatRange, timeAgo } from "@/lib/format";
import { STATUS_LABELS, type LoanStatus } from "@/lib/labels";
import { Badge, Button, Card, ErrorText, SectionTitle, type ButtonVariant, type Tone } from "./ui";

export type Perspective = "borrower" | "owner" | "admin";

const STATUS_TONES: Record<LoanStatus, Tone> = {
  requested: "amber",
  approved: "green",
  declined: "stone",
  cancelled: "stone",
  returned: "sky",
};

export function LoanCard({ loan, perspective }: { loan: LoanView; perspective: Perspective }) {
  const subtitle =
    perspective === "borrower"
      ? `From ${loan.ownerName}`
      : perspective === "owner"
        ? `Requested by ${loan.borrowerName}`
        : `${loan.ownerName} → ${loan.borrowerName}`;

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-stone-900">
            {loan.toolName}
            {loan.toolRemoved && <span className="ml-2 text-xs font-normal text-stone-500">(listing removed)</span>}
          </p>
          <p className="mt-0.5 text-sm text-stone-600">
            {subtitle} · {formatRange(loan.startDate, loan.endDate)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {loan.overdue && <Badge tone="red">Overdue</Badge>}
          <Badge tone={STATUS_TONES[loan.status]}>{STATUS_LABELS[loan.status]}</Badge>
        </div>
      </div>
      <LoanActions loan={loan} perspective={perspective} />
      <Activity items={loan.activity} showErrors={perspective === "admin"} />
    </Card>
  );
}

type Action = { label: string; variant: ButtonVariant; run: () => Promise<unknown> };

function LoanActions({ loan, perspective }: { loan: LoanView; perspective: Perspective }) {
  const approve = useMutation(api.loans.approve);
  const decline = useMutation(api.loans.decline);
  const cancel = useMutation(api.loans.cancel);
  const markReturned = useMutation(api.loans.markReturned);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The buttons only mirror the rules; the mutations check them again.
  const actions: Action[] = [];
  if (perspective === "owner" && loan.status === "requested") {
    actions.push({ label: "Approve", variant: "primary", run: () => approve({ loanId: loan.id }) });
    actions.push({ label: "Decline", variant: "secondary", run: () => decline({ loanId: loan.id }) });
  }
  if (perspective === "owner" && loan.status === "approved") {
    actions.push({ label: "Mark returned", variant: "primary", run: () => markReturned({ loanId: loan.id }) });
  }
  if (perspective === "borrower" && loan.status === "requested") {
    actions.push({ label: "Cancel request", variant: "danger", run: () => cancel({ loanId: loan.id }) });
  }
  if (actions.length === 0) return null;

  async function run(action: Action) {
    setPending(true);
    setError(null);
    try {
      await action.run();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mt-4 space-y-2">
      <div className="flex flex-wrap gap-2">
        {actions.map((action) => (
          <Button key={action.label} variant={action.variant} disabled={pending} onClick={() => run(action)}>
            {action.label}
          </Button>
        ))}
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}

type ActivityItem = LoanView["activity"][number];

const NOTIFIED: Record<LoanStatus, string> = {
  requested: "notified of the request",
  approved: "told it was approved",
  declined: "told it was declined",
  cancelled: "told it was cancelled",
  returned: "thanked for the return",
};

function describe(item: ActivityItem, now: number): { text: string; tone: "ok" | "pending" | "bad" } {
  const when = timeAgo(item.at, now);
  if (item.kind === "overdue_reminder") {
    if (item.status === "sent") return { text: `Reminder sent ${when}`, tone: "ok" };
    if (item.status === "queued") return { text: "Sending a reminder…", tone: "pending" };
    return { text: `Reminder failed ${when}`, tone: "bad" };
  }
  const who = item.recipient === "owner" ? "owner" : "borrower";
  if (item.status === "sent") {
    const what = item.loanStatus ? NOTIFIED[item.loanStatus] : "notified";
    return { text: `${who === "owner" ? "Owner" : "Borrower"} ${what} ${when}`, tone: "ok" };
  }
  if (item.status === "queued") return { text: `Notifying the ${who}…`, tone: "pending" };
  if (item.retrying) return { text: `Couldn't notify the ${who} yet, retrying`, tone: "bad" };
  const attempts = `${item.attempts} ${item.attempts === 1 ? "attempt" : "attempts"}`;
  return { text: `Couldn't notify the ${who} (${attempts})`, tone: "bad" };
}

const DOTS = { ok: "bg-emerald-500", pending: "bg-amber-400", bad: "bg-red-500" };

function Activity({ items, showErrors }: { items: ActivityItem[]; showErrors: boolean }) {
  const now = useNow();
  if (items.length === 0) return null;
  return (
    <div className="mt-4 border-t border-stone-100 pt-3">
      <p className="text-xs font-medium text-stone-400">Automation</p>
      <ul className="mt-1.5 space-y-1">
        {items.map((item) => {
          const { text, tone } = describe(item, now);
          return (
            <li key={item.id} className="flex items-start gap-2 text-xs text-stone-600">
              <span aria-hidden className={`mt-1.5 size-1.5 shrink-0 rounded-full ${DOTS[tone]}`} />
              <span>
                {text}
                {showErrors && item.error && <span className="block text-red-700">{item.error}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const SECTION_TITLES: Record<"borrower" | "owner", Record<"open" | "active" | "past", string>> = {
  borrower: { open: "Waiting for the owner", active: "Borrowed", past: "History" },
  owner: { open: "Waiting for your answer", active: "Lent out", past: "History" },
};

// Groups a person's loans: open requests first, then running loans, then the rest.
export function LoanSections({ loans, perspective }: { loans: LoanView[]; perspective: "borrower" | "owner" }) {
  const titles = SECTION_TITLES[perspective];
  const groups = [
    { key: "open", items: loans.filter((loan) => loan.status === "requested") },
    { key: "active", items: loans.filter((loan) => loan.status === "approved") },
    { key: "past", items: loans.filter((loan) => loan.status !== "requested" && loan.status !== "approved") },
  ] as const;

  return (
    <div className="space-y-8">
      {groups
        .filter((group) => group.items.length > 0)
        .map((group) => (
          <section key={group.key}>
            <SectionTitle count={group.items.length}>{titles[group.key]}</SectionTitle>
            <ul className="space-y-3">
              {group.items.map((loan) => (
                <li key={loan.id}>
                  <LoanCard loan={loan} perspective={perspective} />
                </li>
              ))}
            </ul>
          </section>
        ))}
    </div>
  );
}
