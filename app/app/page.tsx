"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useId, useState, type FormEvent } from "react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorText,
  Field,
  Loading,
  Notice,
  PageHeader,
  TrustedBadge,
  inputClass,
} from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { addDaysUtc as addDays, MAX_LOAN_DAYS, todayUtc } from "@/convex/lib/validation";
import { errorMessage } from "@/lib/errors";
import { CATEGORIES, CATEGORY_LABELS, CONDITION_LABELS, type ToolCategory } from "@/lib/labels";

type Tool = NonNullable<FunctionReturnType<typeof api.tools.list>>[number];

export default function BrowsePage() {
  const [category, setCategory] = useState<ToolCategory | null>(null);
  const tools = useQuery(api.tools.list, category ? { category } : {});
  const [requestingId, setRequestingId] = useState<Id<"tools"> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <>
      <PageHeader
        title="Browse tools"
        description="Everything your neighbors lend. Pick the days you need, and the owner approves."
      />
      <CategoryFilter value={category} onChange={setCategory} />
      {notice && (
        <Notice onDismiss={() => setNotice(null)}>
          {notice}{" "}
          <Link href="/app/requests" className="font-medium underline">
            See my requests
          </Link>
        </Notice>
      )}
      {!tools ? (
        <Loading />
      ) : tools.length === 0 ? (
        <EmptyState title={category ? `No ${CATEGORY_LABELS[category].toLowerCase()} listed yet` : "No tools listed yet"}>
          <Link href="/app/listings" className="font-medium text-emerald-700 hover:underline">
            List one of yours
          </Link>
        </EmptyState>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {tools.map((tool) => (
            <li key={tool.id}>
              <ToolCard
                tool={tool}
                requesting={requestingId === tool.id}
                onRequest={() => {
                  setRequestingId(tool.id);
                  setNotice(null);
                }}
                onClose={() => setRequestingId(null)}
                onRequested={() => {
                  setRequestingId(null);
                  setNotice(`Request sent. ${tool.ownerName} will get a notification.`);
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function CategoryFilter({
  value,
  onChange,
}: {
  value: ToolCategory | null;
  onChange: (category: ToolCategory | null) => void;
}) {
  const options: (ToolCategory | null)[] = [null, ...CATEGORIES];
  return (
    <div role="group" aria-label="Filter by category" className="mb-6 flex flex-wrap gap-2">
      {options.map((option) => {
        const active = option === value;
        return (
          <button
            key={option ?? "all"}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option)}
            className={`rounded-full px-3 py-1 text-sm font-medium ring-1 ring-inset transition-colors ${
              active ? "bg-stone-900 text-white ring-stone-900" : "bg-white text-stone-700 ring-stone-300 hover:bg-stone-50"
            }`}
          >
            {option ? CATEGORY_LABELS[option] : "All"}
          </button>
        );
      })}
    </div>
  );
}

function ToolCard({
  tool,
  requesting,
  onRequest,
  onClose,
  onRequested,
}: {
  tool: Tool;
  requesting: boolean;
  onRequest: () => void;
  onClose: () => void;
  onRequested: () => void;
}) {
  return (
    <Card className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-medium text-stone-900">{tool.name}</h2>
          <p className="mt-0.5 text-sm text-stone-500">
            {CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]}
          </p>
        </div>
        {tool.availability === "available" ? <Badge tone="green">Available</Badge> : <Badge tone="amber">On loan</Badge>}
      </div>
      {tool.description && <p className="mt-3 whitespace-pre-line text-sm text-stone-700">{tool.description}</p>}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-4">
        <p className="flex flex-wrap items-center gap-2 text-sm text-stone-600">
          {tool.isMine ? (
            "Your listing"
          ) : (
            <>
              Lent by {tool.ownerName}
              {tool.ownerTrusted && <TrustedBadge />}
            </>
          )}
        </p>
        {!tool.isMine && !requesting && (
          <Button variant="secondary" onClick={onRequest}>
            Request to borrow
          </Button>
        )}
      </div>
      {requesting && (
        <RequestForm toolId={tool.id} onLoan={tool.availability === "on_loan"} onCancel={onClose} onDone={onRequested} />
      )}
    </Card>
  );
}

function RequestForm({
  toolId,
  onLoan,
  onCancel,
  onDone,
}: {
  toolId: Id<"tools">;
  onLoan: boolean;
  onCancel: () => void;
  onDone: () => void;
}) {
  const id = useId();
  const request = useMutation(api.loans.request);
  const [today] = useState(todayUtc);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(() => addDays(today, 2));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await request({ toolId, startDate, endDate });
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setPending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mt-4 space-y-3 border-t border-stone-100 pt-4">
      {onLoan && <p className="text-sm text-stone-600">It&apos;s lent out right now, but you can ask for later dates.</p>}
      <div className="grid grid-cols-2 gap-3">
        <Field label="From" htmlFor={`${id}-start`}>
          <input
            id={`${id}-start`}
            type="date"
            className={inputClass}
            min={today}
            value={startDate}
            onChange={(e) => {
              const next = e.target.value;
              setStartDate(next);
              if (next && endDate < next) setEndDate(next);
            }}
            required
          />
        </Field>
        <Field label="Until" htmlFor={`${id}-end`}>
          <input
            id={`${id}-end`}
            type="date"
            className={inputClass}
            min={startDate}
            max={startDate ? addDays(startDate, MAX_LOAN_DAYS - 1) : undefined}
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            required
          />
        </Field>
      </div>
      {error && <ErrorText>{error}</ErrorText>}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Sending…" : "Send request"}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
