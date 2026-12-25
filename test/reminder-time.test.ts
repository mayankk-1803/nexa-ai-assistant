import test from "node:test";
import assert from "node:assert/strict";
import {
  durationMs,
  ownerNow,
  resolveReminder,
  futureUTC,
} from "../src/reminderTime.js";
import { interpret } from "../src/services.js";
import { command, entry, Fault } from "../src/schema.js";
import { normalize, applyChanges } from "../src/management.js";

const now = new Date("2026-12-25T06:19:14.262Z");
const text = "मुझे 2 मिनट बाद पानी पीने की याद दिलाना";
test("same duration in English, Hindi and Hinglish, including native digits", () => {
  for (const instruction of [
    text,
    "Remind me in 2 minutes",
    "Remind me after two minutes",
    "मुझे २ मिनट के बाद याद दिलाओ",
    "दो मिनट में याद दिलाओ",
    "Mujhe do minute baad yaad dilana",
    "2 min ke baad reminder lagao",
  ]) {
    assert.equal(durationMs(instruction), 120000, instruction);
  }
  assert.equal(durationMs("in 1 hour and 30 minutes"), 5400000);
  assert.equal(durationMs("2 घंटे बाद याद दिलाना"), 7200000);
  assert.equal(durationMs("1.5 ghante baad"), 5400000);
  assert.equal(durationMs("in 3 days"), 259200000);
  assert.equal(durationMs("in 30 seconds"), 30000);
});
test("original incorrectly zoned Gemini result is overridden using the command clock", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: now.getTime() });
  process.env.GEMINI_API_KEY = "stub";
  process.env.GEMINI_MODEL = "stub";
  t.mock.method(globalThis, "fetch", async () => {
    t.mock.timers.tick(3000);
    return Response.json({
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  kind: "reminders",
                  title: "पानी",
                  dueAt: "2026-12-25T06:21:14.262+05:30",
                }),
              },
            ],
          },
        },
      ],
    });
  });
  const result = await interpret(text);
  assert.ok(result.kind === "reminders");
  assert.equal(result.dueAt, "2026-12-25T06:21:14.262Z");
  assert.equal(ownerNow(now), "2026-12-25T11:49:14+05:30");
  assert.equal(ownerNow(new Date(result.dueAt)), "2026-12-25T11:51:14+05:30");
});
test("model duration and reschedule use the server clock across IST midnight", () => {
  const start = new Date("2026-12-31T18:29:00Z");
  const result = command.parse(
    resolveReminder(
      {
        kind: "reminders",
        title: "Call",
        delay: { value: 2, unit: "minutes" },
      },
      Buffer.from("audio"),
      start,
    ),
  );
  assert.ok(result.kind === "reminders");
  assert.equal(ownerNow(new Date(result.dueAt)), "2027-01-01T00:01:00+05:30");
  const edit = command.parse(
    resolveReminder(
      {
        kind: "modify",
        resource: "reminders",
        operation: "update",
        selector: { title: "Call" },
        changes: { delay: { value: 1, unit: "hours" } },
      },
      "reschedule Call in 45 minutes",
      start,
    ),
  );
  assert.ok(edit.kind === "modify");
  assert.equal(edit.changes?.dueAt, "2026-12-31T19:14:00.000Z");
});
test("absolute timestamps normalize once and require an explicit zone", () => {
  const expected = "2035-01-14T18:45:00.000Z";
  for (const value of [
    "2035-01-15T00:15:00+05:30",
    expected,
    "2035-01-14T13:45:00-05:00",
  ]) {
    const parsed = entry.parse({
      kind: "reminders",
      title: "Night",
      dueAt: value,
    });
    const result = normalize(parsed);
    assert.ok(result.kind === "reminders");
    assert.equal(result.dueAt, expected);
    assert.deepEqual(normalize(result), result);
  }
  for (const dueAt of ["2035-01-15T00:15:00", "2035-02-29T12:00:00Z"])
    assert.equal(
      entry.safeParse({ kind: "reminders", title: "Invalid", dueAt }).success,
      false,
    );
});
test("reject ambiguous or elapsed deadlines, including between preview and confirmation", () => {
  const invalid = (e: unknown) => e instanceof Fault && e.status === 422;
  for (const value of [
    "in 0 minutes",
    "after -5 hours",
    "in 2 or 3 minutes",
    "in 2 minutes tomorrow",
    "in 2 minutes or 5 minutes",
  ])
    assert.throws(() => durationMs(value), invalid);
  assert.throws(
    () => futureUTC("2026-12-25T06:21:14.262+05:30", +now),
    invalid,
  );
  const deadline = futureUTC("2026-12-25T06:21:14.262Z", +now);
  assert.throws(() => futureUTC(deadline, +now + 120000), invalid);
  assert.throws(
    () =>
      applyChanges(
        { kind: "reminders", title: "Call", dueAt: "2035-01-15T09:00:00Z" },
        {
          kind: "modify",
          resource: "reminders",
          operation: "update",
          selector: { title: "Call" },
          changes: { dueAt: "2000-01-01T00:00:00Z" },
        },
      ),
    invalid,
  );
});
