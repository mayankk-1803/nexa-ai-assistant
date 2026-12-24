import { test } from "node:test";
import assert from "node:assert/strict";
import { follow, query, command, action } from "../src/schema.js";
import { resolve, safeFrame } from "../src/memory.js";

const period = { from: "2026-11-01", to: "2026-11-15" };
const base = { kind: "query", language: "en", period };
const change = (fields: object) =>
  follow.parse({ kind: "follow", language: "hi", ...fields });
test("follow-ups retain ranges and category, while resetting explicit filters", () => {
  const original = query.parse({ ...base, resource: "expenses" });
  const food = resolve(original, change({ category: "Food" }));
  const comparison = resolve(food, change({ compareTo: "lastMonth" }));
  assert.deepEqual(comparison, {
    ...base,
    language: "hi",
    resource: "expenses",
    category: "Food",
    compareTo: "lastMonth",
  });
  assert.deepEqual(
    resolve(comparison, change({ category: null, period: "today" })),
    { ...base, language: "hi", resource: "expenses", period: "today" },
  );
});
test("only compatible read filters can be inherited", () => {
  const tasks = query.parse({ ...base, resource: "tasks", status: "pending" });
  assert.deepEqual(resolve(tasks, change({ status: "completed" })), {
    ...tasks,
    language: "hi",
    status: "completed",
  });
  assert.throws(() => resolve(tasks, change({ category: "Food" })));
  assert.throws(() => resolve(tasks, change({ status: "upcoming" })));
  const notes = query.parse({ ...base, resource: "notes", keyword: "चाय" });
  assert.deepEqual(resolve(notes, change({ period: "week" })), {
    ...notes,
    period: "week",
    language: "hi",
  });
});
test("follow-ups cannot approve actions or select a session or an arbitrary operation", () => {
  for (const fields of [
    { confirm: true },
    { session: "other" },
    { sql: "SELECT 1" },
    { command: "shell" },
    { resource: "email" },
  ]) {
    assert.equal(
      command.safeParse({ kind: "follow", language: "en", ...fields }).success,
      false,
    );
  }
  assert.equal(action.safeParse(change({ period: "week" })).success, false);
});
test("sensitive filters and long identifiers are excluded from memory", () => {
  for (const keyword of [
    "Bearer example",
    "api key",
    "password",
    "a".repeat(64),
    "123456",
    "test@example.com",
  ]) {
    assert.equal(
      safeFrame(query.parse({ ...base, resource: "notes", keyword })),
      null,
    );
  }
});
