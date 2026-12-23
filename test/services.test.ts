import { test } from "node:test";
import assert from "node:assert/strict";
import { interpret, execute } from "../src/services.js";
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
test("external actions only target configured services", async (t) => {
  Object.assign(process.env, {
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: "test",
    GOOGLE_REFRESH_TOKEN: "test",
    N8N_WEBHOOK_URL: "http://127.0.0.1:5678/webhook/nexa",
    N8N_TOKEN: "test",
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
  await execute({ kind: "workflow", body: "data" }, "5");
  assert.deepEqual(
    urls.filter((u) => !u.includes("oauth2")).map((u) => new URL(u).hostname),
    [
      "gmail.googleapis.com",
      "www.googleapis.com",
      "sheets.googleapis.com",
      "www.googleapis.com",
      "127.0.0.1",
    ],
  );
});
