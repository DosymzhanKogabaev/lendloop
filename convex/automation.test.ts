import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, sign, verify } from "./lib/hmac";
import { NOON_TODAY, TODAY, setup } from "./testing.helpers";

const N8N_TO_CONVEX = "test-secret-n8n-to-convex";
const CONVEX_TO_N8N = "test-secret-convex-to-n8n";
const WEBHOOK_URL = "https://n8n.test/webhook/lendloop-loan-events";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOON_TODAY);
  vi.stubEnv("N8N_TO_CONVEX_SECRET", N8N_TO_CONVEX);
  vi.stubEnv("CONVEX_TO_N8N_SECRET", CONVEX_TO_N8N);
  vi.stubEnv("N8N_LOAN_EVENTS_URL", WEBHOOK_URL);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function signed(body: unknown, { secret = N8N_TO_CONVEX, timestamp = Date.now() } = {}): Promise<RequestInit> {
  const raw = JSON.stringify(body);
  return {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [TIMESTAMP_HEADER]: String(timestamp),
      [SIGNATURE_HEADER]: `sha256=${await sign(secret, String(timestamp), raw)}`,
    },
    body: raw,
  };
}

// Bob borrowed Alice's drill from Mar 1 to Mar 5, and it's Mar 10 now.
async function setupOverdueLoan() {
  vi.setSystemTime(new Date("2026-03-01T12:00:00Z"));
  const world = await setup();
  const loanId = await world.bob.mutation(api.loans.request, {
    toolId: world.drill,
    startDate: "2026-03-01",
    endDate: "2026-03-05",
  });
  await world.alice.mutation(api.loans.approve, { loanId });
  vi.setSystemTime(NOON_TODAY);
  return { ...world, loanId, reminderKey: `reminder:${loanId}:${TODAY}` };
}

describe("HMAC", () => {
  test("verify accepts the signer's output and nothing else", async () => {
    const ts = String(Date.now());
    const signature = `sha256=${await sign("k", ts, "body")}`;
    expect(await verify("k", ts, signature, "body")).toBe(true);
    expect(await verify("k", ts, signature, "body!")).toBe(false);
    expect(await verify("other", ts, signature, "body")).toBe(false);
    expect(await verify("k", String(Date.now() + 1), signature, "body")).toBe(false);
    expect(await verify("k", ts, signature.toUpperCase(), "body")).toBe(false);
    expect(await verify("k", ts, "sha256=abc", "body")).toBe(false);
    expect(await verify("k", null, signature, "body")).toBe(false);
  });

  test("verify rejects timestamps outside the five-minute window", async () => {
    const old = Date.now() - 6 * 60 * 1000;
    const signature = `sha256=${await sign("k", String(old), "body")}`;
    expect(await verify("k", String(old), signature, "body")).toBe(false);
  });
});

describe("n8n → Convex endpoints", () => {
  test("refuse unsigned, mis-signed, stale and tampered requests", async () => {
    const { t } = await setup();
    const path = "/automation/overdue-loans";

    const unsigned = await t.fetch(path, { method: "POST", body: "{}" });
    expect(unsigned.status).toBe(401);

    const wrongSecret = await t.fetch(path, await signed({}, { secret: "guess" }));
    expect(wrongSecret.status).toBe(401);

    const stale = await t.fetch(path, await signed({}, { timestamp: Date.now() - 6 * 60 * 1000 }));
    expect(stale.status).toBe(401);

    const tampered = await signed({ reminderKey: "a" });
    const changed = await t.fetch("/automation/reminder-result", { ...tampered, body: '{"reminderKey":"b"}' });
    expect(changed.status).toBe(401);

    const ok = await t.fetch(path, await signed({}));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
  });

  test("overdue loans come with only what a reminder needs", async () => {
    const { t, reminderKey } = await setupOverdueLoan();
    const res = await t.fetch("/automation/overdue-loans", await signed({}));
    expect(await res.json()).toEqual({
      date: TODAY,
      loans: [
        {
          reminderKey,
          tool: "Cordless drill",
          endDate: "2026-03-05",
          daysOverdue: 5,
          borrower: { name: "Bob", email: "bob@example.com" },
        },
      ],
    });
  });

  test("reminder write-backs are idempotent and 'sent' is final", async () => {
    const { t, bob, reminderKey } = await setupOverdueLoan();
    const report = async (status: "sent" | "failed") =>
      t.fetch("/automation/reminder-result", await signed({ reminderKey, status, error: "SMTP timeout" }));

    expect(await (await report("failed")).json()).toEqual({ found: true, duplicate: false });
    expect(await (await report("sent")).json()).toEqual({ found: true, duplicate: true });
    expect(await (await report("sent")).json()).toEqual({ found: true, duplicate: true });
    await report("failed");

    const reminders = await t.run((ctx) =>
      ctx.db
        .query("automationEvents")
        .filter((q) => q.eq(q.field("kind"), "overdue_reminder"))
        .collect(),
    );
    expect(reminders).toHaveLength(1);
    expect(reminders[0]).toMatchObject({ status: "sent", attempts: 2, idempotencyKey: reminderKey });
    expect(reminders[0].lastError).toBeUndefined();

    // Reminded today, so a re-run of the daily job skips this loan.
    const rerun = await t.fetch("/automation/overdue-loans", await signed({}));
    expect((await rerun.json()).loans).toEqual([]);

    // The borrower sees it on the loan.
    const [loan] = (await bob.query(api.loans.myRequests, {}))!;
    expect(loan.activity[0]).toMatchObject({ kind: "overdue_reminder", status: "sent" });
  });

  test("reject malformed write-backs", async () => {
    const { t } = await setup();
    const bad = await t.fetch("/automation/reminder-result", await signed({ reminderKey: "x", status: "sent" }));
    expect(bad.status).toBe(400);
    const badStatus = await t.fetch(
      "/automation/reminder-result",
      await signed({ reminderKey: `reminder:abc:${TODAY}`, status: "delivered" }),
    );
    expect(badStatus.status).toBe(400);
    const unknown = await t.fetch(
      "/automation/reminder-result",
      await signed({ reminderKey: `reminder:abc:${TODAY}`, status: "sent" }),
    );
    expect(unknown.status).toBe(404);
  });
});

describe("Convex → n8n notifications", () => {
  test("are signed and carry only the fields n8n needs", async () => {
    const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
      async () => new Response(null, { status: 202 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { t, bob, drill } = await setup();
    await bob.mutation(api.loans.request, { toolId: drill, startDate: TODAY, endDate: "2026-03-12" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(WEBHOOK_URL);
    const headers = init.headers as Record<string, string>;
    const body = init.body as string;
    expect(await verify(CONVEX_TO_N8N, headers[TIMESTAMP_HEADER], headers[SIGNATURE_HEADER], body)).toBe(true);
    expect(JSON.parse(body)).toEqual({
      eventId: expect.stringMatching(/^notify:.+:requested$/),
      type: "loan.status_changed",
      status: "requested",
      tool: "Cordless drill",
      startDate: TODAY,
      endDate: "2026-03-12",
      recipient: { role: "owner", name: "Alice", email: "alice@example.com" },
      otherPartyName: "Bob",
    });
    expect(headers["idempotency-key"]).toBe(JSON.parse(body).eventId);

    const [event] = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(event).toMatchObject({ status: "sent", attempts: 1 });
    expect(event.nextAttemptAt).toBeUndefined();
  });

  test("are retried with backoff, then given up after five attempts", async () => {
    const fetchMock = vi.fn(async () => new Response("down", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const { t, bob, drill } = await setup();
    await bob.mutation(api.loans.request, { toolId: drill, startDate: TODAY, endDate: TODAY });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchMock).toHaveBeenCalledTimes(5);
    const [event] = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(event).toMatchObject({ status: "failed", attempts: 5, lastError: "n8n responded with HTTP 503." });
    expect(event.nextAttemptAt).toBeUndefined();
  });

  test("aren't sent for someone without an email address", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const { t, bob } = await setup();
    const dan = t.withIdentity({ subject: "dan", name: "Dan" });
    await dan.mutation(api.users.store, {});
    const ladder = await dan.mutation(api.tools.create, {
      name: "Ladder",
      category: "hand_tools",
      condition: "good",
      description: "Six metres.",
    });
    await bob.mutation(api.loans.request, { toolId: ladder, startDate: TODAY, endDate: TODAY });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchMock).not.toHaveBeenCalled();
    const [event] = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(event).toMatchObject({ status: "failed", attempts: 1, lastError: "The recipient has no email address." });
    expect(event.nextAttemptAt).toBeUndefined();
  });

  test("recover when n8n comes back", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: ++calls < 3 ? 500 : 200 })),
    );
    const { t, bob, drill } = await setup();
    await bob.mutation(api.loans.request, { toolId: drill, startDate: TODAY, endDate: TODAY });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const [event] = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(event).toMatchObject({ status: "sent", attempts: 3 });
    expect(event.lastError).toBeUndefined();
  });

  test("a stuck delivery is picked up again by the cron", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { t, bob, drill } = await setup();
    await bob.mutation(api.loans.request, { toolId: drill, startDate: TODAY, endDate: TODAY });
    // Pretend the scheduled send was lost: drop it and move past the stuck threshold.
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) {
        await ctx.scheduler.cancel(job._id);
      }
    });
    vi.setSystemTime(Date.now() + 11 * 60 * 1000);

    await t.mutation(internal.automation.retryStuck, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [event] = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(event).toMatchObject({ status: "sent", attempts: 2 });
  });
});
