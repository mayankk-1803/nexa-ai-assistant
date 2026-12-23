import test from "node:test";
import assert from "node:assert/strict";
import { action, entry } from "../src/schema.js";
test("money is positive integer minor units", () => {
  for (const amountMinor of [0, -1, 1.2, 2147483648])
    assert.equal(
      entry.safeParse({
        kind: "expenses",
        title: "Lunch",
        category: "Food",
        amountMinor,
      }).success,
      false,
    );
});
test("rejects mass assignment, missing timezone, unsafe email and unsupported actions", () => {
  for (const data of [
    { kind: "tasks", title: "hi", id: "x" },
    { kind: "reminders", title: "hi", dueAt: "2030-01-01T09:00" },
    {
      kind: "email",
      to: "me@example.org",
      subject: "hello\r\nBcc: test",
      body: "x",
    },
    { kind: "shell" },
  ])
    assert.equal(action.safeParse(data).success, false);
});
test("supports multilingual Unicode and INR default", () => {
  assert.deepEqual(
    entry.parse({
      kind: "expenses",
      amountMinor: 2000,
      title: "चाय",
      category: "Khana",
    }),
    {
      kind: "expenses",
      amountMinor: 2000,
      title: "चाय",
      category: "Khana",
      currency: "INR",
    },
  );
});
