import type { Doc } from "@/convex/_generated/dataModel";

export type ToolCategory = Doc<"tools">["category"];
export type ToolCondition = Doc<"tools">["condition"];
export type LoanStatus = Doc<"loans">["status"];

export const CATEGORY_LABELS: Record<ToolCategory, string> = {
  power_tools: "Power tools",
  hand_tools: "Hand tools",
  garden: "Garden",
  kitchen: "Kitchen",
  camping: "Camping",
  cleaning: "Cleaning",
  other: "Other",
};
export const CATEGORIES = Object.keys(CATEGORY_LABELS) as ToolCategory[];

export const CONDITION_LABELS: Record<ToolCondition, string> = {
  like_new: "Like new",
  good: "Good",
  fair: "Fair",
  worn: "Worn",
};
export const CONDITIONS = Object.keys(CONDITION_LABELS) as ToolCondition[];

export const STATUS_LABELS: Record<LoanStatus, string> = {
  requested: "Requested",
  approved: "Approved",
  declined: "Declined",
  cancelled: "Cancelled",
  returned: "Returned",
};
