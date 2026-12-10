"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { LoanSections } from "@/components/LoanCard";
import { EmptyState, Loading, PageHeader } from "@/components/ui";
import { api } from "@/convex/_generated/api";

export default function RequestsPage() {
  const loans = useQuery(api.loans.myRequests);
  return (
    <>
      <PageHeader title="My requests" description="Tools you asked to borrow, and what happened next." />
      {!loans ? (
        <Loading />
      ) : loans.length === 0 ? (
        <EmptyState title="No requests yet">
          <Link href="/app" className="font-medium text-emerald-700 hover:underline">
            Browse tools
          </Link>{" "}
          to borrow something.
        </EmptyState>
      ) : (
        <LoanSections loans={loans} perspective="borrower" />
      )}
    </>
  );
}
