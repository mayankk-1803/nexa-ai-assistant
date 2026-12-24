import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { z } from "zod";
import { entry, recurrence } from "./schema.js";
type Rule = z.infer<typeof recurrence>;
const offset = 330 * 60000,
  day = 86400000;
const local = (date: Date) => new Date(date.getTime() + offset);
const weekday = (date: Date) => local(date).getUTCDay() || 7;

export function align(first: Date, rule: Rule) {
  if (typeof rule === "string") return first;
  let date = first;
  while (!rule.weekdays.includes(weekday(date)))
    date = new Date(date.getTime() + day);
  return date;
}
// Coalesce missed occurrences, preserving IST wall time and the monthly anchor.
export function nextDue(
  due: Date,
  rule: Rule,
  now: Date,
  anchorDay = local(due).getUTCDate(),
) {
  if (due > now) return due;
  if (rule === "monthly") {
    const start = local(due),
      current = local(now);
    const candidate = (month: number) => {
      const year = current.getUTCFullYear();
      const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
      const date = new Date(start);
      date.setUTCFullYear(year, month, Math.min(anchorDay, last));
      return new Date(date.getTime() - offset);
    };
    const month = current.getUTCMonth();
    const date = candidate(month);
    return date > now ? date : candidate(month + 1);
  }
  const step = rule === "weekly" ? 7 * day : day;
  return align(
    new Date(
      due.getTime() +
        (Math.floor((now.getTime() - due.getTime()) / step) + 1) * step,
    ),
    rule,
  );
}

export function prepare(data: z.infer<typeof entry>, originalDay?: number) {
  if (data.kind !== "reminders") return data;
  const rule = data.recurrence;
  if (!rule)
    return {
      ...data,
      recurrence: Prisma.DbNull,
      anchorDay: null,
      scheduleKey: null,
    };
  const due = align(new Date(data.dueAt), rule);
  const anchorDay =
    rule === "monthly" ? (originalDay ?? local(due).getUTCDate()) : null;
  // Equivalent rules (weekly vs one weekday, daily vs all seven) share a key.
  const days =
    rule === "daily"
      ? [1, 2, 3, 4, 5, 6, 7]
      : rule === "weekly"
        ? [weekday(due)]
        : rule === "monthly"
          ? null
          : rule.weekdays;
  const scheduleKey = createHash("sha256")
    .update(
      JSON.stringify([
        data.title.toLowerCase(),
        days,
        local(due).toISOString().slice(11),
        anchorDay,
      ]),
    )
    .digest("hex");
  return { ...data, dueAt: due, anchorDay, scheduleKey };
}
