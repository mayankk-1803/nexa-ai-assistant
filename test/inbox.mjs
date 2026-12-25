import "dotenv/config";
import assert from "node:assert/strict";
const base = "http://127.0.0.1:" + process.env.PORT + "/api/v1/";
let token;
async function call(path, method = "GET", body, headers = {}) {
  const r = await fetch(base + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
      ...headers,
    },
    body: JSON.stringify(body),
  });
  assert.ok(r.ok, path + " " + r.status);
  if (r.status !== 204) return r.json();
}
token = (await call("login", "POST", { key: process.env.OWNER_KEY })).token;
let id;
try {
  id = (
    await call("reminders", "POST", {
      title: "NEXA scan test",
      dueAt: new Date(Date.now() + 3000).toISOString(),
    })
  ).id;
  for (let i = 0; i < 25; i++) {
    if ((await call("inbox")).some((row) => row.id === id)) {
      console.log("Inbox delivery OK");
      break;
    }
    if (i === 24) assert.fail("Reminder not delivered");
    await new Promise((r) => setTimeout(r, 1000));
  }
} finally {
  if (id)
    await call("reminders/" + id, "DELETE", undefined, { "X-Confirm": id });
  await call("logout", "POST");
}
