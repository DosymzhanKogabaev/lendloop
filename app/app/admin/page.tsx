"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState, type ReactNode } from "react";
import { LoanCard } from "@/components/LoanCard";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorText,
  Loading,
  PageHeader,
  SectionTitle,
  TrustedBadge,
} from "@/components/ui";
import { api } from "@/convex/_generated/api";
import { errorMessage } from "@/lib/errors";
import { CATEGORY_LABELS } from "@/lib/labels";

type AdminUser = FunctionReturnType<typeof api.users.listForAdmin>[number];
type AdminTool = FunctionReturnType<typeof api.tools.listForAdmin>[number];

export default function AdminPage() {
  const me = useQuery(api.users.me);
  const isAdmin = me?.role === "admin";
  // Skipped for everyone else: these queries would refuse them anyway.
  const users = useQuery(api.users.listForAdmin, isAdmin ? {} : "skip");
  const tools = useQuery(api.tools.listForAdmin, isAdmin ? {} : "skip");
  const loans = useQuery(api.loans.listAll, isAdmin ? {} : "skip");

  if (me === undefined) return <Loading />;
  if (!isAdmin) return <EmptyState title="Admins only">This page is for LendLoop admins.</EmptyState>;

  return (
    <>
      <PageHeader title="Admin" description="Moderate listings, mark trusted lenders, and see every loan." />
      <div className="space-y-10">
        <section>
          <SectionTitle count={users?.length}>People</SectionTitle>
          {!users ? <Loading /> : <UsersTable users={users} />}
        </section>
        <section>
          <SectionTitle count={tools?.length}>Listings</SectionTitle>
          {!tools ? (
            <Loading />
          ) : tools.length === 0 ? (
            <EmptyState title="No listings" />
          ) : (
            <ListingsTable tools={tools} />
          )}
        </section>
        <section>
          <SectionTitle count={loans?.length}>All loans</SectionTitle>
          {!loans ? (
            <Loading />
          ) : loans.length === 0 ? (
            <EmptyState title="No loans yet" />
          ) : (
            <ul className="space-y-3">
              {loans.map((loan) => (
                <li key={loan.id}>
                  <LoanCard loan={loan} perspective="admin" />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <Card className="overflow-x-auto p-0">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-stone-200 bg-stone-50 text-xs text-stone-500">
          <tr>
            {head.map((label, i) => (
              <th key={label} scope="col" className={`px-4 py-2.5 font-medium ${i === head.length - 1 ? "text-right" : ""}`}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">{children}</tbody>
      </table>
    </Card>
  );
}

function UsersTable({ users }: { users: AdminUser[] }) {
  return (
    <Table head={["Name", "Email", "Role", "Trusted lender"]}>
      {users.map((user) => (
        <UserRow key={user.id} user={user} />
      ))}
    </Table>
  );
}

function UserRow({ user }: { user: AdminUser }) {
  const setTrusted = useMutation(api.users.setTrustedLender);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    setPending(true);
    setError(null);
    try {
      await setTrusted({ userId: user.id, trusted: !user.trustedLender });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  return (
    <tr>
      <td className="px-4 py-3 font-medium text-stone-900">{user.name}</td>
      <td className="px-4 py-3 text-stone-600">{user.email ?? "—"}</td>
      <td className="px-4 py-3">{user.role === "admin" ? <Badge tone="sky">Admin</Badge> : "User"}</td>
      <td className="px-4 py-3 text-right">
        <div className="flex items-center justify-end gap-2">
          {user.trustedLender && <TrustedBadge />}
          <Button variant="secondary" disabled={pending} onClick={toggle}>
            {user.trustedLender ? "Remove" : "Mark trusted"}
          </Button>
        </div>
        {error && <ErrorText>{error}</ErrorText>}
      </td>
    </tr>
  );
}

function ListingsTable({ tools }: { tools: AdminTool[] }) {
  return (
    <Table head={["Tool", "Category", "Owner", "Moderation"]}>
      {tools.map((tool) => (
        <ListingRow key={tool.id} tool={tool} />
      ))}
    </Table>
  );
}

function ListingRow({ tool }: { tool: AdminTool }) {
  const remove = useMutation(api.tools.remove);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleRemove() {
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
    <tr>
      <td className="px-4 py-3 font-medium text-stone-900">{tool.name}</td>
      <td className="px-4 py-3 text-stone-600">{CATEGORY_LABELS[tool.category]}</td>
      <td className="px-4 py-3 text-stone-600">
        <span className="flex flex-wrap items-center gap-2">
          {tool.ownerName}
          {tool.ownerTrusted && <TrustedBadge />}
        </span>
      </td>
      <td className="px-4 py-3 text-right">
        <div className="flex items-center justify-end gap-2">
          {confirming ? (
            <>
              <Button variant="danger" disabled={pending} onClick={handleRemove}>
                {pending ? "Removing…" : "Confirm removal"}
              </Button>
              <Button variant="ghost" disabled={pending} onClick={() => setConfirming(false)}>
                Cancel
              </Button>
            </>
          ) : (
            <Button variant="ghost" onClick={() => setConfirming(true)}>
              Remove
            </Button>
          )}
        </div>
        {error && <ErrorText>{error}</ErrorText>}
      </td>
    </tr>
  );
}
