import { z } from "zod";
import { Fault } from "./schema.js";

const ownerClock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
export function ownerNow(now: Date) {
  return ownerClock.format(now).replace(" ", "T") + "+05:30";
}

const sizes = {
  seconds: 1000,
  minutes: 60000,
  hours: 3600000,
  days: 86400000,
  weeks: 604800000,
};
const delay = z.strictObject({
  value: z.number().positive().finite(),
  unit: z.enum(["seconds", "minutes", "hours", "days", "weeks"]),
});
const units: Record<string, keyof typeof sizes> = {};
for (const [unit, names] of Object.entries({
  seconds: "second seconds sec secs सेकंड सेकेंड सेकण्ड",
  minutes: "minute minutes min mins मिनट मिनिट",
  hours: "hour hours hr hrs ghanta ghante ghantey घंटा घंटे घण्टे",
  days: "day days din दिन",
  weeks: "week weeks hafta hafte हफ्ता हफ्ते सप्ताह",
}))
  for (const name of names.split(" ")) units[name] = unit as keyof typeof sizes;
const numberWords: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  ten: 10,
  ek: 1,
  do: 2,
  teen: 3,
  paanch: 5,
  एक: 1,
  दो: 2,
  तीन: 3,
  पांच: 5,
  पाँच: 5,
};
const invalid = () =>
  new Fault(
    422,
    "Please specify one positive reminder duration or a future date and time in IST.",
  );
const durationPattern = new RegExp(
  "(?<![\\p{L}\\p{M}\\d.])([+-]?\\d+(?:\\.\\d+)?|" +
    Object.keys(numberWords).join("|") +
    ")\\s*(" +
    Object.keys(units).join("|") +
    ")(?![\\p{L}\\p{M}\\d])",
  "gu",
);

// Recognize explicit intervals even when a model incorrectly sends an absolute timestamp.
export function durationMs(input: string): number | undefined {
  const text = input
    .toLowerCase()
    .replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x966));
  const parts = [...text.matchAll(durationPattern)];
  if (!parts.length) return;
  const first = parts[0],
    last = parts.at(-1)!;
  const prefix = text.slice(0, first.index).trimEnd(),
    suffix = text.slice(last.index + last[0].length).trimStart();
  if (/\d\s*(?:or|ya|या|[-–])\s*$/u.test(prefix)) throw invalid();
  if (
    !/\b(?:in|after)$/.test(prefix) &&
    !/^(?:(?:ke|के)\s*)?(?:baad|bad|mein|me|later|from now|बाद|में)(?![\p{L}\p{M}])/u.test(
      suffix,
    )
  )
    return;
  if (
    /\b(?:tomorrow|yesterday|every|daily|kal|har)\b|(?:^|\s)(?:कल|हर|या)(?=\s|$)|बजे|\d:\d|\b(?:or|ya)\b/u.test(
      text,
    )
  )
    throw invalid();
  let total = 0;
  for (const [i, m] of parts.entries()) {
    if (
      i &&
      !/^\s*(?:,|and|aur|और)?\s*$/.test(
        text.slice(parts[i - 1].index + parts[i - 1][0].length, m.index),
      )
    )
      throw invalid();
    const value = numberWords[m[1]] ?? Number(m[1]);
    if (!(value > 0)) throw invalid();
    total += value * sizes[units[m[2]]];
  }
  return total;
}

export function futureUTC(value: string, now = Date.now()) {
  const instant = Date.parse(value);
  if (!Number.isFinite(instant) || instant <= now) throw invalid();
  return new Date(instant).toISOString();
}

// This adapter runs before the existing strict command schema. delay is model-only.
export function resolveReminder(
  raw: unknown,
  input: string | Buffer,
  now: Date,
) {
  if (!raw || typeof raw !== "object" || !("kind" in raw)) return raw;
  const command = raw as Record<string, unknown>;
  const target =
    command.kind === "reminders"
      ? command
      : command.kind === "modify" &&
          command.resource === "reminders" &&
          command.operation === "update"
        ? command.changes
        : null;
  if (!target || typeof target !== "object" || Array.isArray(target))
    return raw;
  const data = target as Record<string, unknown>;
  let ms = typeof input === "string" ? durationMs(input) : undefined;
  if (data.delay !== undefined) {
    const parsed = delay.safeParse(data.delay);
    if (!parsed.success) throw invalid();
    ms ??= parsed.data.value * sizes[parsed.data.unit];
    delete data.delay;
  }
  if (ms !== undefined) {
    if (!Number.isSafeInteger(ms) || ms <= 0 || ms > 36525 * sizes.days)
      throw invalid();
    data.dueAt = new Date(now.getTime() + ms).toISOString();
  }
  return raw;
}
