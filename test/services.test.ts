import { test } from "node:test";
import assert from "node:assert/strict";
import { interpret, execute } from "../src/services.js";
test("n8n only sends confirmed action data to the local production webhook", async (t) => {
  const url = "http://127.0.0.1:5678/webhook/nexa";
  const token = "a".repeat(64);
  Object.assign(process.env, { N8N_WEBHOOK_URL: url, N8N_TOKEN: token });
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async (target: string, init: RequestInit) => {
      assert.equal(target, url);
      assert.equal(init.method, "POST");
      assert.equal(init.redirect, "error");
      assert.equal(new Headers(init.headers).get("x-nexa-token"), token);
      assert.deepEqual(JSON.parse(String(init.body)), {
        id: "test-id",
        body: "local test",
      });
      return new Response(null, { status: 204 });
    },
  );
  const send = () =>
    execute({ kind: "workflow", body: "local test" }, "test-id");
  await send();
  process.env.N8N_WEBHOOK_URL = "https://example.invalid/webhook/nexa";
  await assert.rejects(send(), /local n8n/);
  process.env.N8N_WEBHOOK_URL = url;
  process.env.N8N_TOKEN = "short";
  await assert.rejects(send(), /local n8n/);
  assert.equal(mock.mock.callCount(), 1);
});
test("pronoun-only comparisons always require prior session context", async (t) => {
  const provider = t.mock.method(globalThis, "fetch", async () => {
    throw Error("unexpected provider call");
  });
  assert.deepEqual(await interpret("Compare that against the previous week?"), {
    kind: "follow",
    language: "en",
    compareTo: "lastWeek",
  });
  assert.deepEqual(await interpret("उसकी तुलना पिछले महीने से करें।"), {
    kind: "follow",
    language: "hi",
    compareTo: "lastMonth",
  });
  assert.equal(provider.mock.callCount(), 0);
});
test("Gemini text and audio adapters validate provider responses", async (t) => {
  process.env.GEMINI_API_KEY = "test";
  process.env.GEMINI_MODEL = "test";
  const expected = { kind: "notes", title: "काम", body: "kal call karna" };
  const mock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      candidates: [
        { content: { parts: [{ text: JSON.stringify(expected) }] } },
      ],
    }),
  );
  for (const input of [
    "make a note",
    "नोट बनाओ",
    "note likho",
    Buffer.from("audio"),
  ])
    assert.deepEqual(await interpret(input, "audio/wav"), expected);
  assert.equal(
    JSON.parse(mock.mock.calls[3].arguments[1].body).contents[0].parts[1]
      .inlineData.mimeType,
    "audio/wav",
  );
  mock.mock.mockImplementation(async () => Response.json({}));
  await assert.rejects(interpret("hello"), /complete action/);
});
test("Roman Hindi query replies preserve the user's script", async (t) => {
  process.env.GEMINI_API_KEY = "test";
  process.env.GEMINI_MODEL = "test";
  const text = JSON.stringify({
    kind: "query",
    language: "hi",
    resource: "notes",
    keyword: "budget",
  });
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ candidates: [{ content: { parts: [{ text }] } }] }),
  );
  for (const [input, language] of [
    ["Mere notes mein budget khojo", "hinglish"],
    ["मेरे नोट्स में budget खोजो", "hi"],
  ]) {
    const result = await interpret(input);
    assert.ok(result.kind === "query" && result.language === language);
  }
});
test("external actions only target configured services", async (t) => {
  Object.assign(process.env, {
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: "test",
    GOOGLE_REFRESH_TOKEN: "test",
    N8N_WEBHOOK_URL: "http://127.0.0.1:5678/webhook/nexa",
    N8N_TOKEN: "a".repeat(64),
  });
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    urls.push(url);
    return Response.json({ access_token: "stub" });
  });
  await execute(
    { kind: "email", to: "test@example.com", subject: "test", body: "test" },
    "1",
  );
  await execute(
    {
      kind: "event",
      title: "test",
      start: "2030-01-01T00:00:00Z",
      end: "2030-01-01T01:00:00Z",
    },
    "2",
  );
  await execute({ kind: "sheet", spreadsheetId: "test", values: ["=1"] }, "3");
  await execute({ kind: "drive", title: "test", body: "data" }, "4");
  await execute({ kind: "folder", title: "NEXA" }, "6");
  await execute({ kind: "spreadsheet", title: "NEXA Expense Tracker" }, "7");
  await execute({ kind: "workflow", body: "data" }, "5");
  assert.deepEqual(
    urls.filter((u) => !u.includes("oauth2")).map((u) => new URL(u).hostname),
    [
      "gmail.googleapis.com",
      "www.googleapis.com",
      "sheets.googleapis.com",
      "www.googleapis.com",
      "www.googleapis.com",
      "sheets.googleapis.com",
      "127.0.0.1",
    ],
  );
});
test("Workspace creation uses fixed Google routes and refreshes before each call", async (t) => {
  Object.assign(process.env, {
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: "test",
    GOOGLE_REFRESH_TOKEN: "test",
  });
  let grants = 0;
  const writes: any[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url === "https://oauth2.googleapis.com/token") {
      assert.equal(
        (init.body as URLSearchParams).get("grant_type"),
        "refresh_token",
      );
      return Response.json({ access_token: "mock" + ++grants });
    }
    assert.equal(
      new Headers(init.headers).get("authorization"),
      "Bearer mock" + grants,
    );
    assert.equal(init.method, "POST");
    writes.push([url, JSON.parse(String(init.body))]);
    return Response.json({ id: "fixture" });
  });
  await execute({ kind: "folder", title: "NEXA" }, "1");
  await execute({ kind: "spreadsheet", title: "NEXA Expense Tracker" }, "2");
  assert.equal(grants, 2);
  assert.deepEqual(writes, [
    [
      "https://www.googleapis.com/drive/v3/files?fields=id",
      { name: "NEXA", mimeType: "application/vnd.google-apps.folder" },
    ],
    [
      "https://sheets.googleapis.com/v4/spreadsheets?fields=spreadsheetId",
      { properties: { title: "NEXA Expense Tracker" } },
    ],
  ]);
});
test("a provider overload does not replay a confirmed Google write", async (t) => {
  Object.assign(process.env, {
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: "test",
    GOOGLE_REFRESH_TOKEN: "test",
  });
  let writes = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url === "https://oauth2.googleapis.com/token")
      return Response.json({ access_token: "mock" });
    writes++;
    return new Response(null, { status: 503 });
  });
  await assert.rejects(
    execute({ kind: "folder", title: "NEXA" }, "test"),
    /Provider failed/,
  );
  assert.equal(writes, 1);
});
