import { Queue, Worker } from "bullmq";
import { db } from "./repositories.js";
import { log } from "./middleware.js";
const connection = {
  host: "127.0.0.1",
  port: Number(process.env.REDIS_PORT || 6380),
};
export const queue = new Queue("nexa", { connection });
export async function tick() {
  const now = new Date();
  await db.entry.updateMany({
    where: { kind: "reminders", dueAt: { lte: now }, notifiedAt: null },
    data: { notifiedAt: now },
  });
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
