# LendLoop

A tool library for a neighborhood. Neighbors list the tools they rarely use and borrow the ones they need. Owners approve every request, and LendLoop reminds borrowers when a tool is overdue.

Next.js 16 · Convex · Clerk · n8n

## What it does

- **Public page.** It shows a tagline and the tools that are free today: name and category only, nothing about the owner. A *Sign in to lend or borrow* button starts sign-in.
- **Signed-in neighbors** can:
  - list a tool (name, category, condition, description), and edit or delete it;
  - request a tool for a date range, or cancel their own request;
  - approve or decline requests for their tools;
  - mark a loan returned.

  The app has four views: **Browse** (every tool with its availability, filterable by category), **My listings**, **My requests** and **Incoming** (requests for your tools).
- **Admins** can remove any listing, see every loan and mark a lender as a **Trusted Lender**. The trusted status shows as a badge on that person's tools.
- **Automations (n8n):**
  - *Request notifications.* Convex calls an n8n webhook whenever a request is created or changes status. n8n emails whoever needs to know: the owner about a new or cancelled request, the borrower about an approval, a decline or a return.
  - *Overdue reminders.* Every day at 09:00 UTC, n8n fetches the overdue loans from Convex. It emails each borrower and writes the result back to Convex.
  - *Error alerts.* If either workflow fails, an error workflow emails on-call.
  - Each loan card shows that loan's automation activity: who was notified, the reminders sent, failures, and retries still pending.

## Run it locally

You need Node 22+, Docker, a Clerk account and a Convex account. All of it runs on the free tiers.

### 1. App, Clerk and Convex

```bash
npm install
cp .env.example .env.local
```

1. Create a Clerk application and paste its development keys into `.env.local`.
2. In Clerk, enable the Convex integration and note your Frontend API URL (`https://<instance>.clerk.accounts.dev`). By default Clerk's session token carries no email. Add it on the **Sessions** page under *Customize session token*, keeping any claims already there:
   ```json
   {
     "email": "{{user.primary_email_address}}",
     "name": "{{user.full_name}}"
   }
   ```
   Without the email claim, LendLoop can't email anyone and `users:setRole` can't find you.
3. Start Convex and leave it running. The first run creates a dev deployment and appends `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL` and `NEXT_PUBLIC_CONVEX_SITE_URL` to `.env.local`.
   ```bash
   npx convex dev
   ```
4. In a second terminal, tell Convex which Clerk instance to trust, then start the app on http://localhost:3000:
   ```bash
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<instance>.clerk.accounts.dev
   npm run dev
   ```
5. Sign in and open the app once, then make yourself an admin. The app itself can't grant roles. You can also run `users:setRole` from the Functions page of the Convex dashboard.
   ```bash
   npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
   ```
   If it says some users have no email on file, add the claim from step 2, then sign out and back in.
6. Optional: load demo data. It adds three neighbors (who can't sign in), six tools and five loans in different states, one of them overdue.
   ```bash
   npx convex run seed:demo     # remove it again with: npx convex run seed:clear
   ```

### 2. Automations: n8n in Docker

```bash
npm run setup:automation              # creates n8n/.env with fresh secrets and stores the signing secrets in Convex
npm run n8n:tunnel                    # starts n8n, Mailpit, the gateway and a tunnel
npm run setup:automation -- --tunnel  # points Convex at the tunnel's webhook URL
```

- **n8n** runs at http://localhost:5678; create the owner account on your first visit. The three workflows and their credentials are imported and published automatically.
- **Mailpit** at http://localhost:8025 catches every email; nothing really leaves your machine.
- **Reminders on demand:** `npm run n8n:remind` runs the overdue reminders now instead of at 09:00 UTC. You can also click *Execute workflow* in the editor.
- **Stopping:** `npm run n8n:down` stops everything. n8n's data stays in the `n8n_data` volume.

The Convex deployment runs in the cloud, so it needs a public URL to reach n8n on your machine. That is what the tunnel is for. A quick tunnel gets a new URL each time its container restarts, so run `npm run setup:automation -- --tunnel` again after a restart.

Without the tunnel (`npm run n8n:up`), reminders still work, because n8n calls Convex. Notifications don't: Convex retries them for about 35 minutes, then marks them failed.

What `n8n/docker-compose.yml` starts:

| Service | Role |
| --- | --- |
| `n8n-init` | Runs before n8n starts. It imports the credentials from `n8n/.env` into n8n's encrypted store, then imports the workflows (filling in URLs and email addresses) and publishes them. |
| `n8n` | The editor and runtime, bound to `127.0.0.1:5678`. |
| `mailpit` | A local SMTP server that catches outgoing mail; its UI is on `127.0.0.1:8025`. |
| `gateway` | Caddy in front of n8n. It forwards only `/webhook/lendloop/*` and answers 404 for everything else. *(tunnel profile)* |
| `tunnel` | A Cloudflare quick tunnel to the gateway. *(tunnel profile)* |

To send real email, put an SMTP server in `n8n/.env`. Then restart the stack (`npm run n8n:down`, `npm run n8n:tunnel`) and re-point Convex at the new tunnel URL.

### Tests

```bash
npm test
```

There are 27 tests. They use [convex-test](https://docs.convex.dev/testing/convex-test) to run the real schema and functions:

- **Access:** what signed-out callers get, owner-only edits, admin-only functions, who may approve, decline, cancel or return, each user's loan lists staying separate, the exact fields of the public list, and appointing an admin.
- **Booking rules:** date validation, overlapping requests and approvals, borrowing your own tool, deleting a tool that's lent out.
- **Automation:**
  - HMAC signing and verification;
  - the HTTP endpoints rejecting unsigned, wrong-key, stale and tampered calls;
  - the exact webhook and overdue payloads, and no event for a recipient without an email;
  - idempotent write-backs;
  - retry with backoff, giving up after five attempts, and the sweeper for lost attempts.

Also checked by hand against the running stack:

- **Webhook signatures:** a signed loan event produces one email, and sending it again produces none. A wrong key, an old timestamp, an altered body or a missing signature all get a 401.
- **Tunnel exposure:** through the tunnel only the webhook path answers. `/`, `/signin` and `/rest/*` return 404.
- **End-to-end request:** a request made through the `loans:request` mutation reaches the owner's inbox, and its event is recorded as sent.
- **Reminders:** the reminder run emails the overdue borrower and records the reminder as sent. A second run the same day sends nothing.
- **Failures:**
  - While SMTP rejected the email, the reminder was recorded as failed; the next run sent it.
  - A notification email that keeps failing triggers the alert from the error workflow.

## Environment variables

| Where | Variable | Purpose |
| --- | --- | --- |
| `.env.local` | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Clerk keys |
| `.env.local` | `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL` | written by `npx convex dev` |
| Convex env | `CLERK_JWT_ISSUER_DOMAIN` | the Clerk Frontend API URL, used to verify sign-in tokens |
| Convex env | `CONVEX_TO_N8N_SECRET` | signs the loan events sent to n8n |
| Convex env | `N8N_TO_CONVEX_SECRET` | verifies the calls from n8n |
| Convex env | `N8N_LOAN_EVENTS_URL` | the n8n webhook, `https://<host>/webhook/lendloop/loan-events` |
| `n8n/.env` | `N8N_ENCRYPTION_KEY` | encrypts n8n's credential store; keep it, or the stored credentials become unreadable |
| `n8n/.env` | `CONVEX_SITE_URL` | the Convex HTTP actions URL (`https://<name>.convex.site`) |
| `n8n/.env` | `CONVEX_TO_N8N_SECRET`, `N8N_TO_CONVEX_SECRET` | the same values as in Convex; imported as n8n credentials |
| `n8n/.env` | `APP_URL`, `FROM_EMAIL`, `ALERT_EMAIL` | links in emails, the sender, and the on-call address |
| `n8n/.env` | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` | outgoing mail; defaults to Mailpit |

`npm run setup:automation` creates `n8n/.env` and sets the two secrets in Convex; its `--tunnel` run sets `N8N_LOAN_EVENTS_URL`. Both `.env.local` and `n8n/.env` are gitignored. `.env.example` and `n8n/.env.example` document them.

## Architecture

```mermaid
flowchart LR
  B[Browser] -- "Clerk session" --> N[Next.js]
  B -- "queries and mutations with a Clerk JWT" --> C[(Convex)]
  C -- "signed POST: loan event" --> T[Cloudflare tunnel]
  T --> G["Caddy: /webhook/lendloop/* only"]
  G --> W[n8n]
  W -- "signed POST: overdue loans, reminder results" --> C
  W -- SMTP --> M[Mailpit or an SMTP server]
```

Convex is the system of record, and every rule is enforced there.

| Path | Contents |
| --- | --- |
| `convex/schema.ts` | `users`, `tools`, `loans` and `automationEvents`, with the indexes the queries use |
| `convex/tools.ts`, `convex/loans.ts`, `convex/users.ts` | The functions the app calls. Each resolves the caller from the Clerk token (`convex/lib/auth.ts`) before checking ownership or role. |
| `convex/lib/loans.ts` | The loan state machine: `requested → approved / declined / cancelled` and `approved → returned`, with who may make each move |
| `convex/automation.ts`, `convex/http.ts`, `convex/crons.ts` | The n8n integration |
| `proxy.ts` | Clerk middleware: `/app/*` requires a session |

### Loans

- **Dates.** Dates are UTC calendar days. A loan can't start in the past or last more than 30 days.
- **No double booking.** A request that overlaps an approved loan is rejected, and approval checks again. Both checks run inside the mutation, and Convex mutations are serializable transactions, so two approvals can't double-book a tool.
- **Deleting tools.** Tools are soft-deleted, so loan history keeps its names. Deleting a tool cancels its open requests, and the borrowers are notified. Only an admin can remove a tool that is lent out or booked.

### Notifications: Convex → n8n

1. **Queued with the change.** The status change and its notification are written in one transaction. The mutation inserts an `automationEvents` row and schedules an action. The row's key, `notify:<loan>:<status>`, means the same change is never queued twice.
2. **Delivery.** The action signs the payload and posts it to n8n with a 10-second timeout. If that fails, it retries after 10 s, 1 min, 5 min and 30 min, then marks the event failed. Every 10 minutes a cron re-sends events whose scheduled attempt was lost, for example because an action crashed.
3. **In n8n.** The webhook checks the signature on the raw body and answers 202 straight away. It then drops any event key it has already seen, writes the email and sends it, with up to three tries.

### Overdue reminders: n8n → Convex

1. **Fetch.** Every day at 09:00 UTC, n8n sends a signed request to `POST /automation/overdue-loans`. Convex returns the approved loans whose end date has passed, leaving out any already reminded today.
2. **Email and report.** n8n emails each borrower and reports every outcome to `POST /automation/reminder-result`: sent, failed, or no email on file.
3. **Idempotent write-back.** Each report has a key per loan and day (`reminder:<loan>:<date>`), and the write-back is an upsert on that key. "Sent" is final, so a retried or repeated call changes nothing. A failed reminder is tried again on the next run.

### Errors

Both workflows name *LendLoop · Automation errors* as their error workflow. If either fails, that workflow emails `ALERT_EMAIL`. Each alert gives the workflow, the failed node, the error message and a link to the execution.

## Security and data minimization

**Access control is enforced in Convex functions.**
- The UI hides what you can't do, but every function re-checks on the server. You can edit only your own tools and act only on loans you're part of, in your own role: the owner approves, declines and marks returned; the borrower cancels.
- A loan you're not part of comes back as "not found" rather than "forbidden", so ids can't be probed.
- Admin functions check the role stored in Convex.
- No one can make themselves an admin from the app: `users:setRole` is an internal function, run from the CLI or the dashboard. Signing in never changes a role.

**The public page shows the minimum.**
- Signed out, the list returns exactly `{ name, category }` for tools that are free today: no ids, owners or descriptions.
- Signed in, neighbors see each other's display names, never their email addresses. Emails are shown only to admins.

**HMAC in both directions, with a separate secret for each.**
- The signature is HMAC-SHA256 over `timestamp + "." + raw body`. It is sent in `x-lendloop-timestamp` and `x-lendloop-signature: sha256=<hex>`.
- The receiver recomputes it over the exact bytes it received and compares in constant time. It rejects timestamps more than 5 minutes off.
- Replays inside that window do no harm: n8n drops event keys it has seen, and the Convex write-back is idempotent.
- The Convex endpoints also cap bodies at 16 KB and validate every field.

**Secrets never appear in code or in the exported JSON.**
- Convex reads its secrets from its environment.
- n8n keeps its secrets in its credential store, encrypted with `N8N_ENCRYPTION_KEY`. The init container imports them from `n8n/.env` at startup.
- The workflows refer to credentials by id only. The files in `n8n/workflows/` contain no secrets, and no deployment URLs either: those are filled in at import.
- In n8n, the Crypto node computes the HMACs from those credentials. Code nodes can't read environment variables (`N8N_BLOCK_ENV_ACCESS_IN_NODE=true`).
- `npm run setup:automation` generates the secrets and hands them to the Convex CLI without printing them.

**n8n is exposed as little as possible.**
- The editor listens on `127.0.0.1` only.
- The tunnel goes through Caddy, which forwards `/webhook/lendloop/*` and returns 404 for the editor, the REST API and every other path.
- n8n's SSRF protection is on, and its telemetry is off.

**Each message carries only what it needs.**
- *Loan event:* the status, tool name and dates, the recipient's role, name and email, and the other party's name. The only identifier is the event key.
- *Overdue list:* the borrower's name and email, the tool name, the due date and the days overdue. Nothing about the owner.
- *Alerts:* no payload data.
- n8n deletes execution data after 7 days.

## What would change for production

- **A stable route to n8n.** Use a named tunnel or an ingress on our own domain instead of a quick tunnel, with rate limiting at the edge. Keep the path allowlist.
- **n8n as a proper service:**
  - Postgres instead of SQLite, and queue mode with Redis and workers;
  - task runners in external mode, and backups;
  - the encryption key and SMTP credentials kept in a secret manager (n8n's external secrets) rather than a file.
- **Secret rotation.** Sign with a key id, accept the previous secret for a grace period, and rotate on a schedule.
- **A real email provider** (Postmark, SES or similar) with an idempotency key per email, bounce and complaint handling, and per-user notification preferences.
- **Close the loop on notifications.** Today Convex records that n8n *accepted* the event; if the email then fails, n8n alerts on-call. In production n8n would write the delivery result back, as it does for reminders, so the loan card shows what actually reached the inbox. That write-back would also become the source of truth for deduplication, which today relies on n8n's history of the last 10,000 event keys.
- **Scale in Convex.** Paginate the lists and store availability on the tool instead of computing it on every read. Rate-limit request creation.
- **Accounts:**
  - sync profile changes and deletions through a Clerk webhook (today the profile is copied at each sign-in);
  - give admins a UI for roles, with an audit log of role changes and removals;
  - add a retention job for old automation events.
- **Time zones.** Dates are UTC days. A real neighborhood would use its own time zone for "today", "overdue" and the reminder hour.
- **Operations:**
  - CI running lint, type checks and tests, plus error tracking for the app;
  - alerts on failed automation events, rather than relying on the activity view;
  - a staging environment with its own Clerk and Convex instances.

## Project layout

```
app/                      Next.js routes: the public page and /app/* (signed in)
components/ hooks/ lib/   UI building blocks, labels and formatting
convex/                   schema, functions, HTTP endpoints, cron, tests
  lib/                    auth, validation, loan rules, HMAC
  seed.ts                 demo data (internal functions)
n8n/
  docker-compose.yml      n8n, Mailpit, gateway and tunnel
  Caddyfile               the gateway's path allowlist
  init/                   imports credentials and workflows on start
  workflows/              the exported workflow JSON
scripts/setup-automation.mjs   generates the secrets and wires Convex to n8n
proxy.ts                  Clerk: /app/* requires a session
```
