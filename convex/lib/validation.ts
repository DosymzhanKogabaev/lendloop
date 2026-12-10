import { ConvexError } from "convex/values";

export const MAX_LOAN_DAYS = 30;

export function cleanText(
  value: string,
  field: string,
  max: number,
  { required = true }: { required?: boolean } = {},
): string {
  const text = value.trim();
  if (required && text.length === 0) throw new ConvexError(`${field} is required.`);
  if (text.length > max) throw new ConvexError(`${field} must be at most ${max} characters.`);
  return text;
}

// Dates are calendar days in UTC, stored as YYYY-MM-DD.
export function todayUtc(now: number = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function addDaysUtc(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function parseDate(value: string, field: string): string {
  const valid =
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if (!valid) throw new ConvexError(`${field} must be a valid date.`);
  return value;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
