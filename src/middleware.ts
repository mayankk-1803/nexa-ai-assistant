import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler, ErrorRequestHandler } from "express";
import { z } from "zod";
import { pino } from "pino";
import { db } from "./repositories.js";
import { Fault } from "./schema.js";
export const log = pino();
const digest = (v: string) => createHash("sha256").update(v).digest();
const key = process.env.OWNER_KEY;
if (!key || key.length < 32) throw Error("Set OWNER_KEY with node setup.mjs");
const expected = digest(key);
export const login: RequestHandler = async (req, res) => {
  const { key } = z.strictObject({ key: z.string() }).parse(req.body);
  if (!timingSafeEqual(expected, digest(key)))
    throw new Fault(401, "Unauthorized");
  const token = randomBytes(32).toString("hex"),
    expires = new Date(Date.now() + 3600000);
  await db.session.create({
    data: { hash: digest(token).toString("hex"), expires },
  });
  res.json({ token, expires });
};
export const authenticate: RequestHandler = async (req, res, next) => {
  const token = req.headers.authorization?.match(
    /^Bearer ([a-f0-9]{64})$/,
  )?.[1];
  const hash = token && digest(token).toString("hex");
  const session =
    hash &&
    (await db.session.findFirst({
      where: { hash, expires: { gt: new Date() } },
    }));
  if (!session) throw new Fault(401, "Unauthorized");
  res.locals.expires = session.expires;
  res.locals.session = hash;
  next();
};
export const errors: ErrorRequestHandler = (err, req, res, next) => {
  if (err.code === "P2002") {
    res.status(409).json({ error: "Duplicate record or recurring schedule" });
    return;
  }
  if (err instanceof z.ZodError) {
    res
      .status(400)
      .json({ error: "Invalid input", fields: err.issues.map((i) => i.path) });
    return;
  }
  const status =
    err instanceof Fault
      ? err.status
      : err.code === "P2025"
        ? 404
        : [400, 413, 415].includes(err.status)
          ? err.status
          : 500;
  if (status >= 500)
    log.error({ status, type: err.name, code: err.code }, "Request failed");
  res.status(status).json({
    error:
      err instanceof Fault
        ? err.message
        : status === 404
          ? "Not found"
          : status === 500
            ? "Internal error"
            : "Invalid request",
  });
};
