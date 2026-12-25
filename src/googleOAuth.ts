import {
  createHash,
  randomBytes,
  createCipheriv,
  createDecipheriv,
  hkdfSync,
} from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import type { RequestHandler } from "express";
import { z } from "zod";
import { db } from "./repositories.js";
import { Fault } from "./schema.js";

export const callbackPath = "/oauth/google/callback";
const ttl = 600_000;
const random = () => randomBytes(32).toString("base64url");
const scope = z.enum([
  "gmail.send",
  "calendar.events",
  "drive.file",
  "spreadsheets",
]);
const tokenFile = ".google-oauth.local";

function config() {
  const client_id = process.env.GOOGLE_CLIENT_ID;
  const client_secret = process.env.GOOGLE_CLIENT_SECRET;
  const origin = "http://127.0.0.1:" + Number(process.env.PORT || 3100);
  const redirect_uri = origin + "/api/v1" + callbackPath;
  if (!client_id || !client_secret)
    throw new Fault(503, "Configure Google OAuth client credentials.");
  if (
    process.env.GOOGLE_REDIRECT_URI &&
    process.env.GOOGLE_REDIRECT_URI !== redirect_uri
  )
    throw new Fault(
      503,
      "Google redirect URI does not match the local callback.",
    );
  return { client_id, client_secret, redirect_uri, origin };
}
function tokenKey() {
  const owner = process.env.OWNER_KEY;
  if (!owner) throw new Fault(503, "Missing owner key.");
  return Buffer.from(
    hkdfSync("sha256", owner, config().client_id, "nexa-google-refresh-v1", 32),
  );
}
export async function googleRefreshToken() {
  if (process.env.GOOGLE_REFRESH_TOKEN) return process.env.GOOGLE_REFRESH_TOKEN;
  try {
    const data = await readFile(tokenFile);
    const cipher = createDecipheriv(
      "aes-256-gcm",
      tokenKey(),
      data.subarray(0, 12),
    );
    cipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([
      cipher.update(data.subarray(28)),
      cipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Fault(503, "Google account unavailable. Connect Google first.");
  }
}
async function saveToken(token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", tokenKey(), iv);
  const body = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  try {
    await writeFile(tokenFile, Buffer.concat([iv, cipher.getAuthTag(), body]), {
      flag: "wx",
      mode: 0o600,
    });
  } catch {
    throw new Fault(
      409,
      "Cannot save Google connection. Check for an existing connection.",
    );
  }
}

// Transient OAuth data stays in the local API process and expires on restart.
type Flow = {
  session: string;
  expires: number;
  scopes: string;
  verifier?: string;
  browser?: string;
};
const flows = new Map<string, Flow>();
function issue(flow: Flow) {
  const id = random();
  flows.set(id, flow);
  setTimeout(
    () => flows.delete(id),
    Math.max(1, flow.expires - Date.now()),
  ).unref();
  return id;
}
function take(value: unknown) {
  const id = z.string().length(43).parse(value);
  const flow = flows.get(id);
  flows.delete(id);
  if (!flow || flow.expires <= Date.now())
    throw new Fault(400, "Invalid or expired Google authorization.");
  return flow;
}
export const startGoogle: RequestHandler = async (req, res) => {
  const { scopes } = z
    .strictObject({ scopes: z.array(scope).min(1).max(4) })
    .parse(req.body);
  const { origin } = config();
  if (process.env.GOOGLE_REFRESH_TOKEN)
    throw new Fault(409, "Google refresh token is already configured.");
  const ticket = issue({
    session: res.locals.session,
    expires: Math.min(Date.now() + ttl, res.locals.expires.getTime()),
    scopes: [...new Set(scopes)]
      .map((s) => "https://www.googleapis.com/auth/" + s)
      .join(" "),
  });
  res.json({ url: origin + "/api/v1/oauth/google/authorize?ticket=" + ticket });
};
export const authorizeGoogle: RequestHandler = (req, res) => {
  const flow = take(req.query.ticket);
  if (flow.verifier) throw new Fault(400, "Invalid authorization ticket.");
  const { client_id, redirect_uri } = config();
  const verifier = random(),
    browser = random();
  const state = issue({ ...flow, verifier, browser });
  res.cookie("nexa_google", browser, {
    httpOnly: true,
    sameSite: "lax",
    path: "/api/v1" + callbackPath,
    maxAge: flow.expires - Date.now(),
  });
  const params = new URLSearchParams({
    client_id,
    redirect_uri,
    state,
    response_type: "code",
    access_type: "offline",
    prompt: "consent",
    scope: flow.scopes,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  res.redirect("https://accounts.google.com/o/oauth2/v2/auth?" + params);
};
export const callbackGoogle: RequestHandler = async (req, res) => {
  const flow = take(req.query.state);
  if (
    !flow.verifier ||
    !flow.browser ||
    !req.headers.cookie?.split(/;\s*/).includes("nexa_google=" + flow.browser)
  )
    throw new Fault(400, "Invalid Google browser session.");
  res.clearCookie("nexa_google", { path: "/api/v1" + callbackPath });
  if (req.query.error) throw new Fault(400, "Google authorization declined.");
  const code = z.string().min(1).max(4096).parse(req.query.code);
  const { client_id, client_secret, redirect_uri } = config();
  const active = async () => {
    if (
      flow.expires <= Date.now() ||
      !(await db.session.findFirst({
        where: { hash: flow.session, expires: { gt: new Date() } },
      }))
    )
      throw new Fault(401, "NEXA session expired.");
  };
  await active();
  const body = new URLSearchParams({
    client_id,
    client_secret,
    redirect_uri,
    code,
    code_verifier: flow.verifier,
    grant_type: "authorization_code",
  });
  const token = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body,
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  if (typeof token?.refresh_token !== "string" || !token.refresh_token)
    throw new Fault(
      502,
      "Google did not issue a refresh token. Restart authorization.",
    );
  if (!flow.scopes.split(" ").every((s) => token.scope?.split(" ").includes(s)))
    throw new Fault(403, "Google did not grant the requested permissions.");
  await active();
  await saveToken(token.refresh_token);
  res.type("text").send("Google connected to NEXA. You may close this tab.");
};
