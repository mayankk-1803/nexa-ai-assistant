import { Fault, type Query } from "./schema.js";
import { readEntries, spending } from "./repositories.js";

const day = 86400000;
const offset = 330 * 60000; // IST, UTC+05:30
export function bounds(period: Query["period"], now: Date) {
  if (period === "all") return undefined;
  if (typeof period === "object")
    return {
      gte: new Date(period.from + "T00:00:00+05:30"),
      lt: new Date(Date.parse(period.to + "T00:00:00+05:30") + day),
    };
  const local = new Date(now.getTime() + offset);
  const midnight = Math.floor(local.getTime() / day) * day - offset;
  let start = midnight,
    end = midnight + day;
  if (period === "week" || period === "lastWeek") {
    start -=
      (((local.getUTCDay() + 6) % 7) + (period === "lastWeek" ? 7 : 0)) * day;
    end = start + 7 * day;
  } else if (period === "month" || period === "lastMonth") {
    const month = local.getUTCMonth() - (period === "lastMonth" ? 1 : 0);
    start = Date.UTC(local.getUTCFullYear(), month, 1) - offset;
    end = Date.UTC(local.getUTCFullYear(), month + 1, 1) - offset;
  } else {
    const delta =
      period === "yesterday" ? -day : period === "tomorrow" ? day : 0;
    start += delta;
    end += delta;
  }
  return { gte: new Date(start), lt: new Date(end) };
}

const money = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
});
const date = (d: Date) =>
  d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  });
export async function answer(q: Query, now = new Date()) {
  const range = bounds(q.period, now);
  const say = (en: string, hi: string, mix: string) =>
    q.language === "hi" ? hi : q.language === "hinglish" ? mix : en;
  const base = {
    type: "query",
    query: q,
    timeZone: "Asia/Kolkata",
    range: range ?? null,
  };
  const empty = say(
    "No matching records found.",
    "कोई मिलती हुई जानकारी नहीं मिली।",
    "Koi matching record nahi mila.",
  );
  if (q.resource === "expenses") {
    const baseline = q.compareTo ? bounds(q.compareTo, now) : undefined;
    if (
      q.compareTo &&
      (!range ||
        !baseline ||
        (range.gte.getTime() === baseline.gte.getTime() &&
          range.lt.getTime() === baseline.lt.getTime()))
    )
      throw new Fault(422, "Choose two different expense periods to compare.");
    const { baselineMinor, ...totals } = await spending(
      range,
      q.category,
      baseline,
    );
    const amount = money.format(totals.totalMinor / 100);
    if (baseline && baselineMinor !== undefined) {
      const differenceMinor = totals.totalMinor - baselineMinor;
      const diff = money.format(Math.abs(differenceMinor) / 100);
      const from = money.format(baselineMinor / 100);
      const delta =
        differenceMinor === 0
          ? say("no change", "कोई बदलाव नहीं", "koi badlav nahi")
          : diff +
            " " +
            (differenceMinor > 0
              ? say("more", "अधिक", "zyada")
              : say("less", "कम", "kam"));
      const message = say(
        `You spent ${amount} versus ${from} (${delta}).`,
        `आपने ${from} की तुलना में ${amount} खर्च किए (${delta})।`,
        `Aapne ${from} ke mukable ${amount} kharch kiye (${delta}).`,
      );
      return {
        ...base,
        ...totals,
        message,
        comparison: {
          range: baseline,
          totalMinor: baselineMinor,
          differenceMinor,
        },
      };
    }
    const categories = totals.categories
      .map((c) => c.category + " " + money.format(c.amountMinor / 100))
      .join(", ");
    const message = totals.count
      ? say(
          `You spent ${amount}.`,
          `आपने ${amount} खर्च किए।`,
          `Aapne ${amount} kharch kiye.`,
        ) +
        " " +
        categories
      : empty;
    return { ...base, message, ...totals };
  }
  const rows = await readEntries(q, range, now);
  const items = rows.slice(0, 50);
  const labels = {
    tasks: say("tasks", "काम", "tasks"),
    notes: say("notes", "नोट", "notes"),
    reminders: say("reminders", "रिमाइंडर", "reminders"),
  };
  const label =
    items.length === 1 && q.language !== "hi"
      ? labels[q.resource].slice(0, -1)
      : labels[q.resource];
  const titles = items
    .slice(0, 5)
    .map((r) => r.title + (r.dueAt ? " (" + date(r.dueAt) + " IST)" : ""))
    .join(", ");
  const n = items.length + (rows.length > 50 ? "+" : "");
  const message = items.length
    ? say(
        `I found ${n} matching ${label}.`,
        `${n} ${label} मिले।`,
        `${n} ${label} mile.`,
      ) +
      " " +
      titles +
      (items.length > 5 ? " …" : "")
    : empty;
  return { ...base, message, items, hasMore: rows.length > 50 };
}
