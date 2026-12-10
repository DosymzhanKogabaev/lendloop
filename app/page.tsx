import { Show, SignInButton, UserButton } from "@clerk/nextjs";
import Link from "next/link";
import { Suspense } from "react";
import { Logo } from "@/components/Logo";
import { PublicTools } from "@/components/PublicTools";

const primaryButton =
  "inline-flex items-center rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600";

// The page is prerendered; only the parts that depend on the session
// (they read the request) stream in behind <Suspense>.
export default function Home() {
  return (
    <div className="flex min-h-full flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-5">
        <Logo />
        <div className="flex h-8 items-center gap-4">
          <Suspense fallback={null}>
            <Show when="signed-out">
              <SignInButton mode="modal" forceRedirectUrl="/app">
                <button type="button" className="text-sm font-medium text-stone-700 hover:text-stone-900">
                  Sign in
                </button>
              </SignInButton>
            </Show>
            <Show when="signed-in">
              <Link href="/app" className="text-sm font-medium text-stone-700 hover:text-stone-900">
                Open the app
              </Link>
              <UserButton />
            </Show>
          </Suspense>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4">
        <section className="py-16 sm:py-24">
          <p className="text-sm font-medium text-emerald-700">A tool library for your neighborhood</p>
          <h1 className="mt-3 max-w-2xl text-4xl font-semibold tracking-tight text-stone-900 sm:text-5xl">
            Borrow what you need. Lend what you don&apos;t.
          </h1>
          <p className="mt-4 max-w-xl text-lg text-stone-600">
            List the drill you use twice a year. Borrow the ladder you need this weekend. Owners approve every
            request, and LendLoop reminds borrowers when a tool is due back.
          </p>
          <div className="mt-8 min-h-10">
            <Suspense fallback={<span className="inline-block h-10 w-56 animate-pulse rounded-lg bg-stone-200" />}>
              <Show when="signed-out">
                <SignInButton mode="modal" forceRedirectUrl="/app">
                  <button type="button" className={primaryButton}>
                    Sign in to lend or borrow
                  </button>
                </SignInButton>
              </Show>
              <Show when="signed-in">
                <Link href="/app" className={primaryButton}>
                  Browse tools
                </Link>
              </Show>
            </Suspense>
          </div>
        </section>

        <section className="pb-20">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold text-stone-900">Available to borrow</h2>
            <p className="text-sm text-stone-500">Sign in to see details and who lends them.</p>
          </div>
          <PublicTools />
        </section>
      </main>

      <footer className="border-t border-stone-200 py-6 text-center text-xs text-stone-500">LendLoop</footer>
    </div>
  );
}
