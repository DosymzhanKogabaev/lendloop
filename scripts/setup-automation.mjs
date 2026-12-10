// Wires Convex and n8n together. Secrets are generated here and never printed.
//
//   npm run setup:automation             creates n8n/.env (keeps values already there) and
//                                        stores the two signing secrets in Convex
//   npm run setup:automation -- --tunnel points Convex at the tunnel's public URL; run it
//                                        after `npm run n8n:tunnel` (the URL changes on restart)
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const n8nEnvPath = join(root, "n8n", ".env");
const composeFile = join(root, "n8n", "docker-compose.yml");
const convexCli = join(root, "node_modules", "convex", "bin", "main.js");

function fail(message) {
  console.error(message);
  process.exit(1);
}

function parseEnv(path) {
  if (!existsSync(path)) return {};
  const values = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match) values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return values;
}

// Runs the Convex CLI directly (no shell), so a secret passed as an argument
// is never echoed or interpreted.
function convexEnvSet(name, value) {
  const result = spawnSync(process.execPath, [convexCli, "env", "set", name, value], { cwd: root, encoding: "utf8" });
  if (result.status !== 0) fail(`Couldn't set ${name} in Convex. Is \`npx convex dev\` set up for this folder?`);
}

if (process.argv.includes("--tunnel")) {
  const logs = spawnSync("docker", ["compose", "-f", composeFile, "--profile", "tunnel", "logs", "tunnel"], {
    encoding: "utf8",
  });
  const urls = `${logs.stdout}${logs.stderr}`.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/g);
  if (!urls) fail("No tunnel URL yet. Run `npm run n8n:tunnel`, wait a few seconds, then try again.");
  const webhookUrl = `${urls.at(-1)}/webhook/lendloop/loan-events`;
  convexEnvSet("N8N_LOAN_EVENTS_URL", webhookUrl);
  console.log(`Convex now sends loan events to ${webhookUrl}`);
} else {
  const local = parseEnv(join(root, ".env.local"));
  const siteUrl = local.NEXT_PUBLIC_CONVEX_SITE_URL || local.CONVEX_SITE_URL;
  if (!siteUrl) fail("Run `npx convex dev` first: .env.local has no NEXT_PUBLIC_CONVEX_SITE_URL.");

  const existing = parseEnv(n8nEnvPath);
  const secret = () => randomBytes(32).toString("hex");
  const values = {
    ...parseEnv(join(root, "n8n", ".env.example")),
    ...existing,
    N8N_ENCRYPTION_KEY: existing.N8N_ENCRYPTION_KEY || secret(),
    CONVEX_SITE_URL: siteUrl,
    CONVEX_TO_N8N_SECRET: existing.CONVEX_TO_N8N_SECRET || secret(),
    N8N_TO_CONVEX_SECRET: existing.N8N_TO_CONVEX_SECRET || secret(),
  };

  const template = readFileSync(join(root, "n8n", ".env.example"), "utf8");
  writeFileSync(
    n8nEnvPath,
    template.replace(/^([A-Z0-9_]+)=.*$/gm, (_, key) => `${key}=${values[key] ?? ""}`),
    { mode: 0o600 },
  );
  convexEnvSet("CONVEX_TO_N8N_SECRET", values.CONVEX_TO_N8N_SECRET);
  convexEnvSet("N8N_TO_CONVEX_SECRET", values.N8N_TO_CONVEX_SECRET);

  console.log("n8n/.env is ready, and Convex has the same two signing secrets.");
  console.log("Next: npm run n8n:tunnel, then npm run setup:automation -- --tunnel");
}
