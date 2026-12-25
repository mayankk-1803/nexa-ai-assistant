import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, unlink, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db } from "../src/repositories.js";
import {
  startGoogle,
  authorizeGoogle,
  callbackGoogle,
  googleRefreshToken,
} from "../src/googleOAuth.js";
test("OAuth validates one-time state, PKCE and browser, encrypts grant", async (t) => {
  const cwd = process.cwd(),
    dir = await mkdtemp(join(tmpdir(), "nexa-test-"));
  process.chdir(dir);
  t.after(async () => {
    process.chdir(cwd);
    await unlink(join(dir, ".google-oauth.local")).catch(() => {});
    await rmdir(dir);
  });
  Object.assign(process.env, {
    GOOGLE_CLIENT_ID: "dummy",
    GOOGLE_CLIENT_SECRET: "test",
    OWNER_KEY: "x".repeat(64),
    GOOGLE_REFRESH_TOKEN: "",
    GOOGLE_REDIRECT_URI: "",
    PORT: "3100",
  });
  const original = db.session.findFirst;
  db.session.findFirst = (async () => ({ hash: "test" })) as any;
  t.after(() => { db.session.findFirst = original; });
  const provider = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      scope: "https://www.googleapis.com/auth/drive.file",
      refresh_token: "mock-grant",
    }),
  );
  let url = "",
    cookie = "";
  const res: any = {
    locals: { session: "test", expires: new Date(Date.now() + 600000) },
    json: (v: any) => (url = v.url),
    cookie: (k: string, v: string) => (cookie = k + "=" + v),
    redirect: (v: string) => (url = v),
    clearCookie() {},
    type() {
      return this;
    },
    send() {},
  };
  async function begin() {
    await startGoogle(
      { body: { scopes: ["drive.file"] } } as any,
      res,
      () => {},
    );
    await authorizeGoogle(
      { query: { ticket: new URL(url).searchParams.get("ticket") } } as any,
      res,
      () => {},
    );
    const params = new URL(url).searchParams;
    assert.equal(
      params.get("redirect_uri"),
      "http://127.0.0.1:3100/api/v1/oauth/google/callback",
    );
    assert.equal(params.get("code_challenge_method"), "S256");
    return {
      query: { state: params.get("state"), code: "dummy" },
      headers: { cookie },
    };
  }
  const finish = async (req: any) => callbackGoogle(req, res, () => {});
  await assert.rejects(finish({ ...(await begin()), headers: {} }), /browser/);
  assert.equal(provider.mock.callCount(), 0);
  const req = await begin();
  await finish(req);
  await assert.rejects(finish(req), /expired/);
  assert.equal(provider.mock.callCount(), 1);
  assert.equal(await googleRefreshToken(), "mock-grant");
  assert.ok(!(await readFile(".google-oauth.local")).includes("mock-grant"));
});
