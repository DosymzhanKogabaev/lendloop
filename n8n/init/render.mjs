// Prepares what `n8n import` needs, from the environment of the n8n-init container:
//   /tmp/lendloop/credentials.json  the signing secrets and SMTP settings, as n8n
//                                   credentials (n8n encrypts them on import)
//   /tmp/lendloop/workflows/*.json  the workflows from the repo, with their
//                                   "Settings" nodes filled in
// /tmp is a tmpfs, so the plain-text secrets never touch the disk. Nothing is logged.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = "/tmp/lendloop";

function fail(message) {
  console.error(`n8n-init: ${message}`);
  process.exit(1);
}

function env(name, { secret = false, fallback } = {}) {
  const value = process.env[name]?.trim() || fallback;
  if (!value) fail(`${name} is not set. Fill in n8n/.env (see n8n/.env.example).`);
  if (secret && value.length < 32) fail(`${name} must be at least 32 characters.`);
  return value;
}

const convexSiteUrl = env("CONVEX_SITE_URL").replace(/\/+$/, "");
if (!/^https:\/\/[a-z0-9-]+\.convex\.site$/.test(convexSiteUrl) && !convexSiteUrl.startsWith("http://")) {
  fail("CONVEX_SITE_URL should look like https://<deployment>.convex.site");
}

const settings = {
  convexSiteUrl,
  appUrl: env("APP_URL", { fallback: "http://localhost:3000" }).replace(/\/+$/, ""),
  fromEmail: env("FROM_EMAIL", { fallback: "LendLoop <notifications@lendloop.test>" }),
  alertEmail: env("ALERT_EMAIL", { fallback: "alerts@lendloop.test" }),
};

// Ids and names match the references in the workflow files.
const credentials = [
  {
    id: "lendloopCvxToN8n",
    name: "LendLoop: Convex → n8n signing secret",
    type: "crypto",
    data: { hmacSecret: env("CONVEX_TO_N8N_SECRET", { secret: true }) },
  },
  {
    id: "lendloopN8nToCvx",
    name: "LendLoop: n8n → Convex signing secret",
    type: "crypto",
    data: { hmacSecret: env("N8N_TO_CONVEX_SECRET", { secret: true }) },
  },
  {
    id: "lendloopSmtp0001",
    name: "LendLoop: SMTP",
    type: "smtp",
    data: {
      host: env("SMTP_HOST", { fallback: "mailpit" }),
      port: Number(env("SMTP_PORT", { fallback: "1025" })),
      secure: process.env.SMTP_SECURE === "true",
      user: process.env.SMTP_USER ?? "",
      password: process.env.SMTP_PASSWORD ?? "",
    },
  },
];

mkdirSync(join(OUT, "workflows"), { recursive: true });
writeFileSync(join(OUT, "credentials.json"), JSON.stringify(credentials), { mode: 0o600 });

for (const file of readdirSync("/workflows").filter((f) => f.endsWith(".json"))) {
  const workflow = JSON.parse(readFileSync(join("/workflows", file), "utf8"));
  for (const node of workflow.nodes) {
    if (node.name !== "Settings") continue;
    for (const assignment of node.parameters.assignments.assignments) {
      if (assignment.name in settings) assignment.value = settings[assignment.name];
    }
  }
  writeFileSync(join(OUT, "workflows", file), JSON.stringify(workflow));
}

console.log("n8n-init: credentials and workflows rendered.");
