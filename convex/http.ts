import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verify } from "./lib/hmac";
import { todayUtc } from "./lib/validation";

// Endpoints called by n8n. Every request must carry a valid HMAC signature
// made with N8N_TO_CONVEX_SECRET (a different secret from the Convex → n8n direction).

const MAX_BODY_BYTES = 16 * 1024;

function json(status: number, data: unknown) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

type Verified = { ok: true; body: Record<string, unknown> } | { ok: false; response: Response };

async function readSigned(req: Request): Promise<Verified> {
  const secret = process.env.N8N_TO_CONVEX_SECRET;
  if (!secret) return { ok: false, response: json(503, { error: "not_configured" }) };

  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return { ok: false, response: json(413, { error: "body_too_large" }) };

  const valid = await verify(secret, req.headers.get(TIMESTAMP_HEADER), req.headers.get(SIGNATURE_HEADER), raw);
  if (!valid) return { ok: false, response: json(401, { error: "invalid_signature" }) };

  try {
    const body: unknown = raw ? JSON.parse(raw) : {};
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error();
    return { ok: true, body: body as Record<string, unknown> };
  } catch {
    return { ok: false, response: json(400, { error: "invalid_json" }) };
  }
}

const http = httpRouter();

// The daily n8n job asks which loans are overdue. "Today" is decided here, not by the caller.
http.route({
  path: "/automation/overdue-loans",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const signed = await readSigned(req);
    if (!signed.ok) return signed.response;
    const today = todayUtc();
    const loans = await ctx.runQuery(internal.automation.overdueLoans, { today });
    return json(200, { date: today, loans });
  }),
});

// n8n reports how each reminder went. Safe to call more than once.
http.route({
  path: "/automation/reminder-result",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const signed = await readSigned(req);
    if (!signed.ok) return signed.response;

    const { reminderKey, status, error } = signed.body;
    const validKey = typeof reminderKey === "string" && /^reminder:[a-z0-9]+:\d{4}-\d{2}-\d{2}$/.test(reminderKey);
    if (!validKey || (status !== "sent" && status !== "failed")) {
      return json(400, { error: "invalid_body" });
    }

    const result = await ctx.runMutation(internal.automation.recordReminder, {
      reminderKey,
      status,
      error: typeof error === "string" ? error : undefined,
    });
    return json(result.found ? 200 : 404, result);
  }),
});

export default http;
