// Live opt-in check. Confirm only a validated, temporary local reminder.
import "dotenv/config";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const base = "http://127.0.0.1:" + (process.env.PORT || 3100) + "/api/v1/";
let token, id;
async function api(route, body, status, method = "POST") {
  const r = await fetch(base + route, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      ...(id ? { "X-Confirm": id } : {}),
    },
    body: JSON.stringify(body),
  });
  assert.equal(r.status, status, route + " HTTP " + r.status);
  if (status !== 204) return r.json();
}
try {
  token = (await api("login", { key: process.env.OWNER_KEY }, 200)).token;
  const sent = Date.now();
  const proposal = await api(
    "commands",
    { text: "मुझे 2 मिनट बाद पानी पीने की याद दिलाना" },
    202,
  );
  const due = Date.parse(proposal.payload.dueAt);
  assert.equal(proposal.payload.kind, "reminders");
  assert.ok(
    !proposal.payload.recurrence &&
      due >= sent + 120000 &&
      due <= sent + 122000,
  );
  assert.ok(proposal.payload.dueAt.endsWith("Z"));
  const saved = await api(
    "actions/" + proposal.id + "/confirm",
    { confirm: true },
    200,
  );
  id = saved.id;
  assert.equal(saved.dueAt, proposal.payload.dueAt);
  assert.ok(Date.parse(saved.createdAt) < due);
  console.log(
    "Request UTC",
    new Date(sent).toISOString(),
    "approved due UTC",
    saved.dueAt,
    "created UTC",
    saved.createdAt,
  );
  const check = () =>
    db.entry.findUniqueOrThrow({
      where: { id },
      select: { notifiedAt: true, dueAt: true },
    });
  assert.equal((await check()).notifiedAt, null);
  await sleep(Math.max(0, due - Date.now() - 1500));
  const early = await check();
  if (Date.now() < due) assert.equal(early.notifiedAt, null);
  while (Date.now() < due + 22000) {
    const row = await check();
    if (row.notifiedAt) {
      assert.equal(row.dueAt.getTime(), due);
      assert.ok(row.notifiedAt.getTime() >= due);
      assert.equal(
        await db.recordAudit.count({
          where: { entryId: id, action: "deliver" },
        }),
        1,
      );
      console.log(
        "BullMQ delivery UTC",
        row.notifiedAt.toISOString(),
        "lag ms",
        row.notifiedAt.getTime() - due,
      );
      break;
    }
    await sleep(500);
  }
  assert.ok((await check()).notifiedAt);
} finally {
  if (id) await api("reminders/" + id, undefined, 204, "DELETE");
  if (token) await api("logout", undefined, 204);
  await db.$disconnect();
}
