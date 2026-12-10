"use client";

import { UserButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Logo } from "@/components/Logo";
import { EmptyState, Loading, TrustedBadge } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import { useStoreUser } from "@/hooks/useStoreUser";

const NAV = [
  { href: "/app", label: "Browse" },
  { href: "/app/listings", label: "My listings" },
  { href: "/app/requests", label: "My requests" },
  { href: "/app/incoming", label: "Incoming" },
];

export default function AppLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { isLoading, isReady, error } = useStoreUser();
  const me = useQuery(api.users.me, isReady ? {} : "skip");
  const incoming = useQuery(api.loans.incoming, isReady ? {} : "skip");
  const waiting = incoming?.filter((loan) => loan.status === "requested").length ?? 0;
  // Only a convenience: the admin page and its queries check the role themselves.
  const links = me?.role === "admin" ? [...NAV, { href: "/app/admin", label: "Admin" }] : NAV;

  let content = children;
  if (error) {
    content = <EmptyState title="We couldn't load your account">{error}</EmptyState>;
  } else if (isLoading) {
    content = <Loading />;
  } else if (!isReady) {
    content = (
      <EmptyState title="You're signed in, but the backend doesn't see it yet">
        Check that Clerk&apos;s Convex integration is enabled and CLERK_JWT_ISSUER_DOMAIN is set in Convex.
      </EmptyState>
    );
  }

  return (
    <div className="flex min-h-full flex-col">
      <header className="sticky top-0 z-10 border-b border-stone-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Logo />
          <nav aria-label="Main" className="order-last -mx-1 flex w-full gap-1 overflow-x-auto sm:order-none sm:w-auto">
            {links.map((link) => {
              const active = link.href === "/app" ? pathname === "/app" : pathname.startsWith(link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                    active ? "bg-stone-100 text-stone-900" : "text-stone-600 hover:bg-stone-50 hover:text-stone-900"
                  }`}
                >
                  {link.label}
                  {link.href === "/app/incoming" && waiting > 0 && (
                    <span className="rounded-full bg-emerald-700 px-1.5 text-xs text-white">
                      {waiting}
                      <span className="sr-only"> waiting for your answer</span>
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            {me?.trustedLender && <TrustedBadge />}
            <UserButton />
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{content}</main>
    </div>
  );
}
