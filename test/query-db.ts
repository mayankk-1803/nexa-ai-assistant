// Run separately against a quiet local instance. Only the Gemini response is stubbed.
import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../src/repositories.js";
import { preview } from "../src/controllers.js";
import { memory, memoryKey, clearMemory, converse } from "../src/memory.js";
import { answer } from "../src/queries.js";
import { query } from "../src/schema.js";
import type { Prisma } from "@prisma/client";

const tag = randomUUID();
const expires = new Date(Date.now() + 120000);
const before = new Date("2091-06-09T18:29:59.999Z");
const first = new Date("2091-06-09T18:30:00Z");
const last = new Date("2091-06-10T18:29:59.999Z");
const after = new Date("2091-06-10T18:30:00Z");
const fixtures: Prisma.EntryCreateManyInput[] = [
  ...[before, first, last, after, first].map((createdAt, i) => ({
    kind: "expenses" as const,
    category: i === 2 ? "food" : "Food",
    amountMinor: [999, 10005, 245, 888, 777][i],
    currency: i === 4 ? "USD" : "INR",
    createdAt,
    title: tag,
  })),
  {
    kind: "expenses",
    category: "Travel",
    currency: "INR",
    amountMinor: 5000,
    createdAt: first,
    title: tag,
  },
  { kind: "notes", title: tag, body: "Entry_100% NEXA", createdAt: first },
  ...[false, true].map((done) => ({
    kind: "tasks" as const,
    title: tag,
    done,
    dueAt: first,
  })),
  ...[before, after].map((dueAt) => ({
    kind: "reminders" as const,
    title: tag,
    dueAt,
  })),
];
const data = fixtures.map((row) => ({ ...row, id: randomUUID() }));
const snapshot = async () =>
  Promise.all([
    db.entry.findMany({
      select: { id: true, updatedAt: true },
      orderBy: { id: "asc" },
    }),
    db.proposal.findMany({
      select: { id: true, used: true, expires: true },
      orderBy: { id: "asc" },
    }),
    db.session.findMany({
      select: { expires: true },
      orderBy: { expires: "asc" },
    }),
  ]);
const original = globalThis.fetch;
const period = { from: "2091-06-10", to: "2091-06-10" };
const run = (resource: string, filters: Record<string, unknown> = {}) =>
  answer(
    query.parse({
      kind: "query",
      resource,
      language: "en",
      period,
      ...filters,
    }),
    first,
  );
try {
  await db.session.create({ data: { hash: tag, expires } });
  await db.entry.createMany({ data });
  const initial = await snapshot();
  const read = { kind: "query", resource: "expenses", language: "en", period };
  globalThis.fetch = async () =>
    Response.json({
      candidates: [{ content: { parts: [{ text: JSON.stringify(read) }] } }],
    });
  let response: any;
  await preview(
    { path: "/commands", body: { text: "Expenses on June 10 2091" } } as any,
    {
      locals: { session: tag, expires },
      json: (result: unknown) => {
        response = result;
      },
    } as any,
    () => assert.fail(),
  );
  assert.equal(response.type, "query");
  assert.equal(response.totalMinor, 15250);
  const key = memoryKey(tag);
  const ttl = await memory.ttl(key);
  assert.ok(ttl > 0 && ttl <= 120);
  const category = await converse(
    { kind: "follow", language: "hinglish", category: "Food" },
    tag,
    expires,
  );
  assert.ok("totalMinor" in category && category.totalMinor === 10250);
  const comparison = await converse(
    {
      kind: "follow",
      language: "hi",
      compareTo: { from: "2091-06-09", to: "2091-06-09" },
    },
    tag,
    expires,
  );
  assert.ok(
    "comparison" in comparison && comparison.comparison?.totalMinor === 999,
  );
  assert.equal(comparison.comparison.differenceMinor, 9251);
  const stored = await memory.get(key);
  assert.ok(
    stored &&
      !stored.includes(tag) &&
      !stored.includes("10250") &&
      !stored.includes("amountMinor"),
  );
  await memory.pexpire(key, 10);
  await new Promise((resolve) => setTimeout(resolve, 60));
  await assert.rejects(
    converse({ kind: "follow", language: "en", period: "today" }, tag, expires),
    /restate/,
  );
  console.log(
    "Verified session TTL, contextual Food comparison (10250 - 999 = 9251 paise), privacy and expiration.",
  );
  assert.equal(response.count, 3);
  assert.equal(response.items.length, 3);
  assert.equal(response.hasMore, false);
  assert.deepEqual(
    response.categories.map((c: any) => c.amountMinor),
    [10250, 5000],
  );
  for (const p of ["today", "week", "month"]) {
    const totals = await run("expenses", { period: p, category: "FOOD" });
    assert.ok("totalMinor" in totals);
    const start = new Date(totals.range!.gte),
      end = new Date(totals.range!.lt);
    const sum = await db.entry.aggregate({
      where: {
        kind: "expenses",
        category: { equals: "food", mode: "insensitive" },
        createdAt: { gte: start, lt: end },
        currency: "INR",
      },
      _sum: { amountMinor: true },
    });
    assert.equal(totals.totalMinor, sum._sum.amountMinor);
  }
  for (const [resource, filters, expected] of [
    ["tasks", { status: "pending" }, 1],
    ["tasks", { status: "completed" }, 1],
    ["notes", { keyword: "_100% nexa" }, 1],
    ["notes", { keyword: "missing" }, 0],
    [
      "reminders",
      { status: "upcoming", period: { from: "2091-06-09", to: "2091-06-11" } },
      1,
    ],
    [
      "reminders",
      { status: "overdue", period: { from: "2091-06-09", to: "2091-06-11" } },
      1,
    ],
  ] as const) {
    const result = await run(resource, filters);
    assert.ok("items" in result);
    assert.equal(result.items.filter((r) => r.title === tag).length, expected);
  }
  assert.ok(
    JSON.stringify(initial) === JSON.stringify(await snapshot()),
    "Database changed during reads",
  );
  console.log(
    "Verified INR 152.50, categories, date boundaries, task and reminder filters, note search and unchanged database snapshot.",
  );
} finally {
  globalThis.fetch = original;
  await db.session.deleteMany({ where: { hash: tag } });
  await db.entry.deleteMany({
    where: { title: tag, id: { in: data.map((d) => d.id) } },
  });
  await db.$disconnect();
  await clearMemory(tag);
  memory.disconnect();
}
