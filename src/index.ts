import "dotenv/config";
import { app } from "./routes.js";
import { db } from "./repositories.js";
import { startWorker, queue } from "./reminders.js";
import { log } from "./middleware.js";
import { memory } from "./memory.js";
await db.$connect();
const worker = await startWorker();
const server = app.listen(Number(process.env.PORT || 3100), "127.0.0.1", () =>
  log.info("NEXA ready"),
);
function shutdown() {
  server.close(async () => {
    await worker.close();
    await queue.close();
    memory.disconnect();
    await db.$disconnect();
  });
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
