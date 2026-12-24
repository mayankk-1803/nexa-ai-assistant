import { Queue, Worker } from "bullmq";
import { db } from "./repositories.js";
import { log } from "./middleware.js";
import { connection } from "./redis.js";
import { nextDue } from "./schedule.js";
import { recurrence } from "./schema.js";
export const queue = new Queue("nexa", { connection });
export async function tick() {
  const now = new Date();
  await db.entry.updateMany({
    where: {
      kind: "reminders",
      dueAt: { lte: now },
      notifiedAt: null,
      scheduleKey: null,
    },
    data: { notifiedAt: now },
  });
  const due = await db.entry.findMany({
    where: {
      kind: "reminders",
      dueAt: { lte: now },
      scheduleKey: { not: null },
    },
    orderBy: { dueAt: "asc" },
    take: 200,
  });
  for (const row of due) {
    const next = nextDue(
      row.dueAt!,
      recurrence.parse(row.recurrence),
      now,
      row.anchorDay ?? undefined,
    );
    // Only the worker holding the current version may advance this occurrence.
    await db.entry.updateMany({
      where: { id: row.id, version: row.version },
      data: { dueAt: next, notifiedAt: now },
    });
  }
  await db.session.deleteMany({ where: { expires: { lt: now } } });
  await db.proposal.deleteMany({ where: { expires: { lt: now } } });
}
export async function startWorker() {
  queue.on("error", () => log.error("Queue disconnected"));
  const worker = new Worker("nexa", tick, { connection });
  worker.on("error", () => log.error("Worker disconnected"));
  worker.on("failed", () => log.error("Reminder scan failed"));
  await queue.upsertJobScheduler(
    "due",
    { every: 15000 },
    { name: "scan", opts: { removeOnComplete: 10, removeOnFail: 50 } },
  );
  return worker;
}
