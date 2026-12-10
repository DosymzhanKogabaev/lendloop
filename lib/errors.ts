import { ConvexError } from "convex/values";

// Convex functions throw ConvexError with a message meant for the user.
// Anything else is unexpected, so we don't show its details.
export function errorMessage(error: unknown): string {
  if (error instanceof ConvexError && typeof error.data === "string") return error.data;
  return "Something went wrong. Please try again.";
}
