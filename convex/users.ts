import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { getCurrentUser, requireAdmin } from "./lib/auth";

// Called by the app after sign-in. Creates the user's row on the first visit and
// keeps name and email in sync with Clerk. It never changes role or trust.
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("Please sign in first.");

    // A display name only; we don't fall back to the email, so it isn't shown to neighbors.
    const name = identity.name?.trim() || identity.givenName?.trim() || "Neighbor";
    const email = identity.email?.trim().toLowerCase();

    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();
    if (existing) {
      if (existing.name !== name || existing.email !== email) {
        await ctx.db.patch("users", existing._id, { name, email });
      }
      return existing._id;
    }
    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name,
      email,
      role: "user",
      trustedLender: false,
    });
  },
});

export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    if (!user) return null;
    return { id: user._id, name: user.name, role: user.role, trustedLender: user.trustedLender };
  },
});

// Admins are appointed from the CLI or the Convex dashboard only, never from the app:
//   npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
export const setRole = internalMutation({
  args: { email: v.string(), role: v.union(v.literal("admin"), v.literal("user")) },
  handler: async (ctx, { email, role }) => {
    const matches = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email.trim().toLowerCase()))
      .take(2);
    if (matches.length === 0) {
      // Clerk's session token has no email unless it's added as a claim (see README).
      const withoutEmail = await ctx.db
        .query("users")
        .withIndex("by_email", (q) => q.eq("email", undefined))
        .first();
      throw new ConvexError(
        withoutEmail
          ? "No user with this email. Some users have no email on file: add the email claim to the Clerk session token (see README), then sign in again."
          : "No user with this email. Sign in to the app once first.",
      );
    }
    if (matches.length > 1) throw new ConvexError("Several users share this email; set the role in the dashboard.");
    const user = matches[0];
    await ctx.db.patch("users", user._id, { role });
    return { userId: user._id, role };
  },
});

export const listForAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").collect();
    return users.map((u) => ({
      id: u._id,
      name: u.name,
      email: u.email ?? null,
      role: u.role,
      trustedLender: u.trustedLender,
    }));
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    await requireAdmin(ctx);
    const user = await ctx.db.get("users", userId);
    if (!user) throw new ConvexError("User not found.");
    await ctx.db.patch("users", userId, { trustedLender: trusted });
  },
});
