// HMAC-SHA256 signing for the Convex <-> n8n integration, on the Web Crypto API
// (available in Convex queries, mutations, actions and HTTP actions).
//
// The signature covers `${timestamp}.${rawBody}`. The receiver rejects
// timestamps older than MAX_SKEW_MS, so a captured request can't be replayed later,
// and the timestamp can't be swapped without breaking the signature.

export const SIGNATURE_HEADER = "x-lendloop-signature";
export const TIMESTAMP_HEADER = "x-lendloop-timestamp";
export const MAX_SKEW_MS = 5 * 60 * 1000;

const encoder = new TextEncoder();

function importKey(secret: string, usage: "sign" | "verify") {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage],
  );
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> | null {
  if (hex.length !== 64 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const bytes = new Uint8Array(new ArrayBuffer(32));
  for (let i = 0; i < 32; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export async function sign(secret: string, timestamp: string, body: string): Promise<string> {
  const key = await importKey(secret, "sign");
  return toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${body}`)));
}

export async function signedHeaders(secret: string, body: string): Promise<Record<string, string>> {
  const timestamp = Date.now().toString();
  return {
    [TIMESTAMP_HEADER]: timestamp,
    [SIGNATURE_HEADER]: `sha256=${await sign(secret, timestamp, body)}`,
  };
}

// crypto.subtle.verify compares in constant time.
export async function verify(
  secret: string,
  timestamp: string | null,
  signature: string | null,
  body: string,
  now: number = Date.now(),
): Promise<boolean> {
  if (!timestamp || !signature?.startsWith("sha256=")) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > MAX_SKEW_MS) return false;
  const expected = fromHex(signature.slice("sha256=".length));
  if (!expected) return false;
  const key = await importKey(secret, "verify");
  return crypto.subtle.verify("HMAC", key, expected, encoder.encode(`${timestamp}.${body}`));
}
