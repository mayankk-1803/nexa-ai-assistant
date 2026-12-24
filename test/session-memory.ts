// Uses only a synthetic session and a fixed query. No provider calls.
import "dotenv/config";
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { db } from "../src/repositories.js";
import { memory, memoryKey, clearMemory, converse } from "../src/memory.js";
const token = randomBytes(32).toString("hex");
const hash = createHash("sha256").update(token).digest("hex");
const key = memoryKey(hash);
const expires = new Date(Date.now() + 3600000);
const call = (path: string, method: string, body?: object) =>
  fetch("http://127.0.0.1:" + (process.env.PORT || 3100) + "/api/v1/" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: JSON.stringify(body),
  });
try {
  await db.session.create({ data: { hash, expires } });
  const seed = () =>
    converse(
      {
        kind: "query",
        resource: "tasks",
        period: "today",
        language: "en",
        status: "pending",
      },
      hash,
      expires,
    );
  await seed();
  const ttl = await memory.ttl(key);
  assert.ok(
    ttl > 0 &&
      Math.abs(
        ttl - Math.min(Number(process.env.MEMORY_TTL_SECONDS || 1800), 3600),
      ) <= 3,
  );
  assert.equal((await call("commands", "POST", { text: "yes" })).status, 422);
  assert.equal(await db.proposal.count({ where: { session: hash } }), 0);
  assert.equal((await call("memory", "DELETE")).status, 204);
  assert.equal(await memory.exists(key), 0);
  await seed();
  assert.equal(await memory.exists(key), 1);
  assert.equal((await call("logout", "POST")).status, 204);
  assert.equal(await memory.exists(key), 0);
  assert.equal((await call("memory", "DELETE")).status, 401);
  await db.session.create({
    data: { hash, expires: new Date(Date.now() - 10000) },
  });
  assert.equal((await call("memory", "DELETE")).status, 401);
  console.log(
    "Verified configured TTL, chat approval rejection, clear, logout deletion, revoked and expired sessions.",
  );
} finally {
  await db.session.deleteMany({ where: { hash } });
  await db.$disconnect();
  await clearMemory(hash);
  memory.disconnect();
}
