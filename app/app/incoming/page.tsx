"use client";

import { useQuery } from "convex/react";
import { LoanSections } from "@/components/LoanCard";
import { EmptyState, Loading, PageHeader } from "@/components/ui";
import { api } from "@/convex/_generated/api";

export default function IncomingPage() {
  const loans = useQuery(api.loans.incoming);
  return (
    <>
      <PageHeader
        title="Incoming requests"
        description="Neighbors who want to borrow your tools. Approve, decline, and mark tools returned."
      />
      {!loans ? (
        <Loading />
      ) : loans.length === 0 ? (
        <EmptyState title="No requests for your tools yet">They show up here as soon as someone asks.</EmptyState>
      ) : (
        <LoanSections loans={loans} perspective="owner" />
      )}
    </>
  );
}
