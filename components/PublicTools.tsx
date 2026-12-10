"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { CATEGORY_LABELS } from "@/lib/labels";
import { Badge, EmptyState, Loading } from "./ui";

// The public board: name and category only, the two fields the query returns.
export function PublicTools() {
  const tools = useQuery(api.tools.listPublic);
  if (tools === undefined) return <Loading />;
  if (tools.length === 0) {
    return <EmptyState title="Nothing to borrow yet">Sign in and list the first tool.</EmptyState>;
  }
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {tools.map((tool, index) => (
        <li
          key={`${index}-${tool.name}`}
          className="flex items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-sm"
        >
          <span className="truncate font-medium text-stone-900">{tool.name}</span>
          <Badge>{CATEGORY_LABELS[tool.category]}</Badge>
        </li>
      ))}
    </ul>
  );
}
