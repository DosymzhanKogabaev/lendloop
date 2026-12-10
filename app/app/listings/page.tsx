"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";
import { ToolForm } from "@/components/ToolForm";
import { Badge, Button, Card, EmptyState, ErrorText, Loading, Notice, PageHeader } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { errorMessage } from "@/lib/errors";
import { CATEGORY_LABELS, CONDITION_LABELS } from "@/lib/labels";

type Listing = NonNullable<FunctionReturnType<typeof api.tools.listMine>>[number];

export default function ListingsPage() {
  const tools = useQuery(api.tools.listMine);
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<Id<"tools"> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <>
      <PageHeader
        title="My listings"
        description="Tools you lend to neighbors."
        action={
          !adding && (
            <Button
              onClick={() => {
                setAdding(true);
                setNotice(null);
              }}
            >
              List a tool
            </Button>
          )
        }
      />
      {notice && <Notice onDismiss={() => setNotice(null)}>{notice}</Notice>}
      {adding && (
        <Card className="mb-6">
          <h2 className="mb-4 font-medium text-stone-900">List a tool</h2>
          <ToolForm
            submitLabel="Publish listing"
            onCancel={() => setAdding(false)}
            onSubmit={async (values) => {
              await create(values);
              setAdding(false);
              setNotice(`“${values.name.trim()}” is listed. Neighbors can request it now.`);
            }}
          />
        </Card>
      )}
      {!tools ? (
        <Loading />
      ) : tools.length === 0 ? (
        !adding && (
          <EmptyState title="You haven't listed anything yet">
            Got a drill, a ladder or a tent you rarely use? List it and help a neighbor.
          </EmptyState>
        )
      ) : (
        <ul className="space-y-3">
          {tools.map((tool) => (
            <li key={tool.id}>
              {editingId === tool.id ? (
                <Card>
                  <h2 className="mb-4 font-medium text-stone-900">Edit listing</h2>
                  <ToolForm
                    initial={{
                      name: tool.name,
                      category: tool.category,
                      condition: tool.condition,
                      description: tool.description,
                    }}
                    submitLabel="Save changes"
                    onCancel={() => setEditingId(null)}
                    onSubmit={async (values) => {
                      await update({ toolId: tool.id, ...values });
                      setEditingId(null);
                    }}
                  />
                </Card>
              ) : (
                <ListingCard tool={tool} onEdit={() => setEditingId(tool.id)} />
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ListingCard({ tool, onEdit }: { tool: Listing; onEdit: () => void }) {
  const remove = useMutation(api.tools.remove);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleDelete() {
    setPending(true);
    setError(null);
    try {
      await remove({ toolId: tool.id });
    } catch (e) {
      setError(errorMessage(e));
      setPending(false);
      setConfirming(false);
    }
  }

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-medium text-stone-900">{tool.name}</h2>
          <p className="mt-0.5 text-sm text-stone-500">
            {CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]}
          </p>
          {tool.description && <p className="mt-2 whitespace-pre-line text-sm text-stone-700">{tool.description}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {tool.pendingRequests > 0 && (
            <Link href="/app/incoming">
              <Badge tone="amber">
                {tool.pendingRequests} {tool.pendingRequests === 1 ? "request" : "requests"} waiting
              </Badge>
            </Link>
          )}
          {tool.availability === "available" ? <Badge tone="green">Available</Badge> : <Badge tone="amber">On loan</Badge>}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {confirming ? (
          <>
            <span className="text-sm text-stone-700">
              Delete this listing?{tool.pendingRequests > 0 && " Its open requests will be cancelled."}
            </span>
            <Button variant="danger" disabled={pending} onClick={handleDelete}>
              {pending ? "Deleting…" : "Delete"}
            </Button>
            <Button variant="ghost" disabled={pending} onClick={() => setConfirming(false)}>
              Keep it
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onEdit}>
              Edit
            </Button>
            <Button variant="ghost" onClick={() => setConfirming(true)}>
              Delete
            </Button>
          </>
        )}
      </div>
      {error && (
        <div className="mt-2">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </Card>
  );
}
