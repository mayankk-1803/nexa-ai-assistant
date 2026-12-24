import test from "node:test";
import assert from "node:assert/strict";
import { align, nextDue, prepare } from "../src/schedule.js";
import { modify } from "../src/schema.js";
import { applyChanges } from "../src/management.js";
const at = (day: string) => new Date(day + "T00:15:00+05:30");
test("equivalent schedules share a duplicate guard", () => {
  const base = {
    kind: "reminders" as const,
    title: "Call",
    dueAt: at("2024-01-01").toISOString(),
  };
  const a = prepare({ ...base, recurrence: "weekly" }),
    b = prepare({ ...base, recurrence: { weekdays: [1] } });
  assert.ok(
    "scheduleKey" in a && "scheduleKey" in b && a.scheduleKey === b.scheduleKey,
  );
});
test("recurrence advances by IST calendar dates and coalesces downtime", () => {
  const start = at("2024-01-01");
  assert.deepEqual(nextDue(start, "daily", at("2024-01-11")), at("2024-01-12"));
  assert.deepEqual(
    nextDue(start, "weekly", at("2024-01-11")),
    at("2024-01-15"),
  );
  assert.deepEqual(align(start, { weekdays: [3, 5] }), at("2024-01-03"));
  assert.deepEqual(
    nextDue(start, { weekdays: [1, 5] }, at("2024-01-05")),
    at("2024-01-08"),
  );
});
test("monthly clamp preserves the original day", () => {
  const start = at("2024-01-31");
  const feb = nextDue(start, "monthly", start);
  assert.deepEqual(feb, at("2024-02-29"));
  assert.deepEqual(nextDue(feb, "monthly", feb, 31), at("2024-03-31"));
  assert.deepEqual(
    nextDue(start, "monthly", at("2025-02-01")),
    at("2025-02-28"),
  );
});
test("selector validation prohibits bulk edits, SQL and conflicting locators", () => {
  for (const selector of [
    {},
    { position: 0 },
    { id: "bad" },
    { where: "anything" },
    { position: 1, title: "test" },
    { period: "all" },
  ])
    assert.equal(
      modify.safeParse({
        kind: "modify",
        operation: "delete",
        resource: "tasks",
        selector,
      }).success,
      false,
    );
});
test("invalid cross-kind changes fail before preview", () => {
  const edit = modify.parse({
    kind: "modify",
    operation: "update",
    resource: "tasks",
    selector: { title: "test" },
    changes: { body: "text" },
  });
  assert.throws(() =>
    applyChanges({ kind: "tasks", title: "test", done: false }, edit),
  );
});
