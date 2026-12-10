// Test helpers. The two dots in the file name keep it out of the Convex deployment.
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import schema from "./schema";

export const TODAY = "2026-03-10";
export const NOON_TODAY = new Date(`${TODAY}T12:00:00Z`);

// Four people: Alice lends a drill, Bob and Carol borrow, Ada is the admin.
export async function setup() {
  const t = convexTest(schema);
  const alice = t.withIdentity({ subject: "alice", name: "Alice", email: "alice@example.com" });
  const bob = t.withIdentity({ subject: "bob", name: "Bob", email: "bob@example.com" });
  const carol = t.withIdentity({ subject: "carol", name: "Carol", email: "carol@example.com" });
  const admin = t.withIdentity({ subject: "ada", name: "Ada", email: "ada@example.com" });
  for (const person of [alice, bob, carol, admin]) {
    await person.mutation(api.users.store, {});
  }
  await t.mutation(internal.users.setRole, { email: "ada@example.com", role: "admin" });

  const drill = await alice.mutation(api.tools.create, {
    name: "Cordless drill",
    category: "power_tools",
    condition: "good",
    description: "Two batteries and a charger.",
  });
  return { t, alice, bob, carol, admin, drill };
}
