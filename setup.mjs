import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
const secret = () => randomBytes(32).toString("hex");
const env = readFileSync(".env.example", "utf8")
  .replaceAll("GENERATE", secret())
  .replace(/^OWNER_KEY=$/m, "OWNER_KEY=" + secret())
  .replace(/^N8N_TOKEN=$/m, "N8N_TOKEN=" + secret());
writeFileSync(".env", env, { flag: "wx", mode: 0o600 });
