import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import * as c from "./controllers.js";
import { authenticate, login, log, errors } from "./middleware.js";
import { db } from "./repositories.js";
import { queue } from "./reminders.js";
import { clearMemory } from "./memory.js";
import {
  startGoogle,
  authorizeGoogle,
  callbackGoogle,
  callbackPath,
} from "./googleOAuth.js";
export const app = express();
app.use(
  helmet(),
  (req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.on("finish", () =>
      log.info({
        method: req.method,
        route: req.route?.path,
        status: res.statusCode,
      }),
    );
    next();
  },
  rateLimit({ windowMs: 60000, limit: 180 }),
  express.json({ limit: "64kb" }),
);
app.get("/health", async (req, res) => {
  await db.$queryRaw`SELECT 1`;
  const ready = await Promise.race([
    queue.getJobCounts("active").then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 2000)),
  ]);
  if (!ready) {
    res.sendStatus(503);
    return;
  }
  res.json({ status: "ok" });
});
const api = express.Router();
app.use("/api/v1", api);
api.post("/login", rateLimit({ windowMs: 60000, limit: 8 }), login);
api.get("/oauth/google/authorize", authorizeGoogle);
api.get(callbackPath, callbackGoogle);
api.use(authenticate);
api.post("/oauth/google/start", startGoogle);
api.get("/google/status", c.workspaceStatus);
api.delete("/memory", async (req, res) => {
  await clearMemory(res.locals.session);
  res.sendStatus(204);
});
api.post("/logout", async (req, res) => {
  await db.session.deleteMany({ where: { hash: res.locals.session } });
  await clearMemory(res.locals.session);
  res.sendStatus(204);
});
api.get("/inbox", async (req, res) => {
  res.json(
    await db.entry.findMany({
      where: { kind: "reminders", notifiedAt: { not: null } },
      orderBy: { notifiedAt: "desc" },
      take: 100,
    }),
  );
});
api.post(
  "/voice",
  express.raw({ type: ["audio/wav", "audio/mpeg", "audio/ogg"], limit: "8mb" }),
  c.preview,
);
api.post("/commands", c.preview);
api.get("/audit/:id", c.history);
api.post("/actions", c.preview);
api.post("/actions/:id/confirm", c.confirm);
api.route("/:kind").get(c.list).post(c.save);
api.route("/:kind/:id").get(c.get).put(c.save).delete(c.remove);
app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});
app.use(errors);
