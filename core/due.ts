// Which checks are due on a day. Dates are local YYYY-MM-DD text, so they compare as text.
import { repeatRule } from "./format.ts";
import type { Check, Done } from "./format.ts";

export type Due = { check: Check; since: string };

/** The checks due today, each with the day it became due, oldest first. */
export function dueChecks(checks: Check[], done: Done[], today: string): Due[] {
  const out: Due[] = [];
  for (const check of checks) {
    const since = dueSince(check, today);
    if (since === undefined) continue;
    const isDone = done.some((d) => d.id === check.id && (check.due !== undefined || (since <= d.date && d.date <= today)));
    if (!isDone) out.push({ check, since });
  }
  return out.sort((a, b) => (a.since < b.since ? -1 : a.since > b.since ? 1 : 0));
}

export function runsFor(check: Check, agent: string): boolean {
  return check.who === "agent" || check.who === "both" || check.who === agent;
}

/** The day a check became due, done or not; undefined when it is not due yet. */
export function dueSince(check: Check, today: string): string | undefined {
  if (check.due !== undefined) return check.due <= today ? check.due : undefined;
  const since = currentStart(check, today);
  return since === undefined || (check.from !== undefined && since < check.from) ? undefined : since;
}

/** The day the current day, week or month of a repeating check starts; undefined when it hasn't come yet this month. */
function currentStart(check: Check, today: string): string | undefined {
  const rule = repeatRule(check.repeat);
  if (!rule) return undefined;
  if (rule.every === "day") return today;
  const date = new Date(`${today}T00:00:00Z`);
  const [year, month, dayOfMonth] = [date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()];
  if (rule.every === "week") {
    const daysBack = (((date.getUTCDay() + 6) % 7) - rule.weekday + 7) % 7;
    return iso(Date.UTC(year, month, dayOfMonth - daysBack));
  }
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const first = Math.min(rule.day, lastDay);
  return dayOfMonth >= first ? iso(Date.UTC(year, month, first)) : undefined;
}

export const dayBefore = (day: string): string => iso(new Date(`${day}T00:00:00Z`).getTime() - 86_400_000);
export const dayAfter = (day: string): string => iso(new Date(`${day}T00:00:00Z`).getTime() + 86_400_000);

const iso = (time: number): string => new Date(time).toISOString().slice(0, 10);
