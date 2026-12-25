import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID, createHash, randomBytes } from "node:crypto";
import { db } from "../src/repositories.js";
import { memory, clearMemory, converse } from "../src/memory.js";
import { queue } from "../src/reminders.js";
import { setTimeout as wait } from "node:timers/promises";

const tag = "NEXA-" + randomUUID();
const sessions = [0, 1].map(() => {
  const token = randomBytes(32).toString("hex");
  return {
    token,
    hash: createHash("sha256").update(token).digest("hex"),
    expires: new Date(Date.now() + 120000),
  };
});
async function call(
  path: string,
  body?: unknown,
  expected = 200,
  method = "POST",
  session = 0,
) {
  const r = await fetch(
    "http://127.0.0.1:" + (process.env.PORT || 3100) + "/api/v1/" + path,
    {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + sessions[session].token,
      },
      body: JSON.stringify(body),
    },
  );
  assert.equal(r.status, expected, path + " got " + r.status);
  return r.json();
}
const create = (resource: string, data: object) =>
  call(resource, { title: tag, ...data }, 201);
const edit = (
  resource: string,
  selector: object,
  changes?: object,
  status = 202,
) =>
  call(
    "actions",
    {
      kind: "modify",
      operation: changes ? "update" : "delete",
      resource,
      selector,
      changes,
    },
    status,
  );
const confirm = (id: string, status = 200, session = 0) =>
  call(
    "actions/" + id + "/confirm",
    { confirm: true },
    status,
    "POST",
    session,
  );
const get = (id: string) => db.entry.findUniqueOrThrow({ where: { id } });
try {
  await db.session.createMany({
    data: sessions.map(({ hash, expires }) => ({ hash, expires })),
  });
  const dueAt = "2093-01-12T06:30:00.000Z";
  const task = await create("tasks", { dueAt });
  await create("tasks", { dueAt });
  assert.equal(
    (await edit("tasks", { title: tag }, undefined, 422)).type,
    "clarification",
  );
  await edit("tasks", { id: "invalid" }, undefined, 400);
  await edit("tasks", { id: randomUUID() }, undefined, 404);
  const range = { from: "2093-01-12", to: "2093-01-12" };
  const list = await converse(
    {
      kind: "query",
      resource: "tasks",
      status: "pending",
      period: range,
      language: "en",
    },
    sessions[0].hash,
    sessions[0].expires,
  );
  assert.equal(list.items.length, 2);
  assert.ok(list.items.every((r) => r.title === tag));
  await create("tasks", { dueAt });
  const intent = await edit("tasks", { position: 2 }, { done: true });
  assert.equal(intent.payload.recordId, list.items[1].id);
  assert.equal(intent.payload.before.done, false);
  assert.equal(intent.payload.after.done, true);
  await confirm(intent.id, 409, 1);
  const competing = await Promise.allSettled([
    confirm(intent.id),
    confirm(intent.id),
  ]);
  assert.equal(competing.filter((r) => r.status === "fulfilled").length, 1);
  assert.ok(
    competing.some((r) => r.status === "rejected" && r.reason.actual === 409),
  );
  const id = list.items[1].id;
  assert.equal((await get(id)).done, true);
  await edit("tasks", { position: 2 }, { done: false }, 409);
  const reopen = await edit("tasks", { id }, { done: false });
  const stale = await edit("tasks", { id });
  await confirm(reopen.id);
  await confirm(stale.id, 409);
  assert.equal((await get(id)).done, false);
  const expired = await edit("tasks", { id });
  await db.proposal.update({
    where: { id: expired.id },
    data: { expires: new Date(0) },
  });
  await confirm(expired.id, 409);
  const audit = await call("audit/" + id, undefined, 200, "GET");
  assert.deepEqual(
    audit.map((r: any) => r.action),
    ["reopen", "complete", "create"],
  );
  const expense = await create("expenses", {
    amountMinor: 199,
    category: "Other",
  });
  await confirm(
    (
      await edit(
        "expenses",
        { id: expense.id },
        { amountMinor: 12345, title: tag + " revised", category: "Food" },
      )
    ).id,
  );
  const e = await get(expense.id);
  assert.deepEqual(
    [e.title, e.amountMinor, e.category, e.currency],
    [tag + " revised", 12345, "Food", "INR"],
  );
  const note = await create("notes", { body: "Initial" });
  await confirm((await edit("notes", { keyword: tag }, { body: "Edited" })).id);
  await confirm((await edit("notes", { id: note.id }, { append: "दूध" })).id);
  assert.equal((await get(note.id)).body, "Edited\nदूध");
  for (const [resource, target] of [
    ["notes", note.id],
    ["expenses", expense.id],
    ["tasks", id],
  ]) {
    await confirm((await edit(resource, { id: target })).id);
    assert.equal(await db.entry.count({ where: { id: target } }), 0);
  }
  console.log(
    "Verified CRUD, ordinal identity after insertion, ambiguity, invalid IDs, isolation, replay, race, expiry, stale previews and audit.",
  );
  assert.ok(await queue.getJobScheduler("due"));
  const first = new Date(Date.now() + 5000).toISOString();
  const rule = {
    kind: "reminders",
    title: tag,
    dueAt: first,
    recurrence: "daily",
  };
  const r = await confirm((await call("actions", rule, 202)).id);
  await confirm((await call("actions", rule, 202)).id, 409);
  for (let i = 0; i < 27 && !(await get(r.id)).notifiedAt; i++)
    await wait(1000);
  const delivered = await get(r.id);
  assert.ok(delivered.notifiedAt);
  assert.ok(delivered.notifiedAt.getTime() >= Date.parse(first));
  assert.equal(delivered.dueAt!.getTime(), Date.parse(first) + 86400000);
  assert.equal(
    await db.recordAudit.count({ where: { entryId: r.id, action: "deliver" } }),
    1,
  );
  const future = new Date(Date.now() + 7000).toISOString();
  await confirm(
    (
      await edit(
        "reminders",
        { id: r.id },
        { dueAt: future, recurrence: "weekly" },
      )
    ).id,
  );
  assert.equal((await get(r.id)).dueAt!.toISOString(), future);
  await confirm((await edit("reminders", { id: r.id })).id);
  await wait(23500);
  assert.equal(await db.entry.count({ where: { id: r.id } }), 0);
  assert.equal(
    await db.recordAudit.count({ where: { entryId: r.id, action: "deliver" } }),
    1,
  );
  assert.equal(
    await db.recordAudit.count({ where: { entryId: r.id, action: "cancel" } }),
    1,
  );
  console.log(
    "Verified BullMQ delivery, next occurrence, duplicate suppression, rescheduling and cancellation past next due scan.",
  );
} finally {
  const hashes = sessions.map((s) => s.hash);
  await db.proposal.deleteMany({ where: { session: { in: hashes } } });
  await db.entry.deleteMany({ where: { title: { startsWith: tag } } });
  await db.session.deleteMany({ where: { hash: { in: hashes } } });
  await Promise.all(hashes.map(clearMemory));
  memory.disconnect();
  await queue.close();
  await db.$disconnect();
}
