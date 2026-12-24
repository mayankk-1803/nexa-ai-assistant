import { PrismaClient, Kind, type Prisma } from "@prisma/client";
import { z } from "zod";
import { entry, Fault, type Query } from "./schema.js";
import { prepare } from "./schedule.js";
type Range = { gte: Date; lt: Date } | undefined;

// Escape LIKE metacharacters so note searches match literal keywords.
export const literal = (s: string) => s.replace(/[\\%_]/g, "\\$&");
export function readEntries(
  q: Exclude<Query, { resource: "expenses" }>,
  range: Range,
  now: Date,
) {
  const kind = q.resource;
  if (kind === "notes") {
    const match = {
      contains: literal(q.keyword ?? ""),
      mode: "insensitive" as const,
    };
    return db.entry.findMany({
      where: {
        kind,
        createdAt: range,
        OR: q.keyword ? [{ title: match }, { body: match }] : undefined,
      },
      select: {
        id: true,
        version: true,
        title: true,
        body: true,
        createdAt: true,
        dueAt: true,
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: 51,
    });
  }
  const upcoming = kind === "reminders" && q.status === "upcoming";
  const overdue = kind === "reminders" && q.status === "overdue";
  return db.entry.findMany({
    where: {
      kind,
      dueAt: range,
      done:
        kind === "tasks" && q.status !== "all"
          ? q.status === "completed"
          : undefined,
      AND: upcoming
        ? [{ dueAt: { gte: now } }]
        : overdue
          ? [{ dueAt: { lt: now } }]
          : undefined,
    },
    select: {
      id: true,
      version: true,
      title: true,
      done: true,
      dueAt: true,
      recurrence: true,
    },
    orderBy: [
      kind === "reminders"
        ? { dueAt: upcoming ? "asc" : "desc" }
        : { createdAt: "desc" },
      { id: "asc" },
    ],
    take: 51,
  });
}
export async function spending(
  range: Range,
  category?: string,
  baseline?: Range,
) {
  const where: Prisma.EntryWhereInput = {
    kind: "expenses",
    currency: "INR",
    createdAt: range,
    category: category
      ? { equals: literal(category), mode: "insensitive" }
      : undefined,
  };
  const aggregate = db.entry.groupBy({
    by: ["category"],
    where,
    _sum: { amountMinor: true },
    _count: true,
  });
  const [groups, items, comparison] = await db.$transaction(
    [
      aggregate,
      db.entry.findMany({
        where,
        select: {
          id: true,
          version: true,
          title: true,
          category: true,
          amountMinor: true,
          createdAt: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: 50,
      }),
      db.entry.aggregate({
        where: baseline
          ? { ...where, createdAt: baseline }
          : { id: { in: [] } },
        _sum: { amountMinor: true },
      }),
    ],
    { isolationLevel: "RepeatableRead" },
  );
  const buckets = new Map<string, { category: string; amountMinor: number }>();
  let totalMinor = 0,
    count = 0;
  for (const row of groups) {
    const name = row.category ?? "Other",
      key = name.toLowerCase();
    const bucket = buckets.get(key) ?? { category: name, amountMinor: 0 };
    bucket.amountMinor += row._sum.amountMinor ?? 0;
    buckets.set(key, bucket);
    totalMinor += row._sum.amountMinor ?? 0;
    count += row._count;
  }
  const baselineMinor = comparison._sum.amountMinor ?? 0;
  if (!Number.isSafeInteger(totalMinor) || !Number.isSafeInteger(baselineMinor))
    throw new Fault(422, "Please select a shorter expense period.");
  return {
    currency: "INR",
    ...(baseline ? { baselineMinor } : {}),
    items,
    hasMore: count > items.length,
    totalMinor,
    count,
    categories: [...buckets.values()].sort(
      (a, b) => b.amountMinor - a.amountMinor,
    ),
  };
}
export const db = new PrismaClient();
type Data = z.infer<typeof entry>;
export const entries = {
  list: (kind: Kind, skip: number) =>
    db.entry.findMany({
      where: { kind },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take: 50,
    }),
  get: (kind: Kind, id: string) =>
    db.entry.findUniqueOrThrow({ where: { id, kind } }),
  create: (data: Data) => db.entry.create({ data: prepare(data) }),
  replace: (id: string, data: Data) =>
    db.entry.update({
      where: { id, kind: data.kind },
      data: { dueAt: null, notifiedAt: null, ...prepare(data) },
    }),
  remove: (kind: Kind, id: string) => db.entry.delete({ where: { id, kind } }),
};
export async function claim(
  id: string,
  session: string,
  tx: Prisma.TransactionClient,
) {
  const [row] = await tx.proposal.updateManyAndReturn({
    where: { id, session, used: false, expires: { gt: new Date() } },
    data: { used: true },
  });
  if (!row) throw new Fault(409, "Confirmation unavailable");
  return row.payload;
}
