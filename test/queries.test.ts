import test from "node:test";
import assert from "node:assert/strict";
import { bounds } from "../src/queries.js";
import { query, action, Fault } from "../src/schema.js";
import { interpret } from "../src/services.js";
test("IST midnight, Monday, leap month and inclusive date ranges", () => {
  const now = new Date("2024-03-03T18:30:00Z");
  assert.equal(bounds("today", now)?.gte.toISOString(), now.toISOString());
  assert.equal(
    bounds("week", now)?.lt.toISOString(),
    "2024-03-10T18:30:00.000Z",
  );
  assert.equal(
    bounds("lastMonth", now)?.lt.toISOString(),
    "2024-02-29T18:30:00.000Z",
  );
  assert.deepEqual(
    bounds({ from: "2024-03-04", to: "2024-03-04" }, now),
    bounds("today", now),
  );
  assert.equal(bounds("lastWeek", now)?.lt.toISOString(), now.toISOString());
});
test("read allowlist rejects arbitrary fields, invalid ranges and writes", () => {
  const base = { kind: "query", resource: "tasks", language: "en" };
  for (const extra of [
    { sql: "SELECT 1" },
    { status: "overdue" },
    { period: { from: "2026-04-01", to: "2026-03-01" } },
    { resource: "workflow" },
    { where: {} },
  ])
    assert.equal(query.safeParse({ ...base, ...extra }).success, false);
  assert.equal(action.safeParse(base).success, false);
});
test("safe Gemini errors and ambiguous output", async (t) => {
  process.env.GEMINI_API_KEY = "dummy";
  process.env.GEMINI_MODEL = "test";
  for (const [status, expected, pattern] of [
    [429, 429, /quota/],
    [400, 503, /credentials/],
    [403, 503, /permissions/],
    [404, 503, /model/],
    [503, 503, /process/],
    [0, 503, /connection/],
    [200, 422, /question/],
  ] as const) {
    const stub = t.mock.method(globalThis, "fetch", async () => {
      if (!status) throw Error("private");
      return Response.json(
        {
          error: { message: "private api key" },
          candidates: [{ content: { parts: [{ text: "{}" }] } }],
        },
        { status },
      );
    });
    await assert.rejects(
      interpret("what?"),
      (e) =>
        e instanceof Fault &&
        e.status === expected &&
        pattern.test(e.message) &&
        !e.message.includes("private"),
    );
    stub.mock.restore();
  }
});
