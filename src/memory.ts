import { Redis } from "ioredis";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { connection } from "./redis.js";
import { Fault, query, type Query, type follow } from "./schema.js";
import { answer } from "./queries.js";
import { db } from "./repositories.js";

const ttl = z.coerce
  .number()
  .int()
  .min(1)
  .max(86400)
  .parse(process.env.MEMORY_TTL_SECONDS ?? 1800);
export const memory = new Redis({
  ...connection,
  lazyConnect: true,
  maxRetriesPerRequest: 1,
  commandTimeout: 2500,
});
memory.on("error", () => {}); // Operations surface a sanitized 503.
export const memoryKey = (session: string) =>
  "nexa:context:" + createHash("sha256").update(session).digest("hex");
const missing = () =>
  new Fault(
    422,
    "Please restate the topic and period. The previous context is missing, expired or incompatible.",
  );
async function redis<T>(operation: () => Promise<T>) {
  try {
    return await operation();
  } catch {
    throw new Fault(503, "Conversation memory unavailable. Try again.");
  }
}
export async function clearMemory(session: string) {
  await redis(() => memory.del(memoryKey(session)));
}
export async function selected(
  session: string,
  resource: string,
  position: number,
) {
  const value = await redis(() => memory.get(memoryKey(session)));
  if (!value) throw missing();
  try {
    const frame = JSON.parse(value);
    if (frame.query.resource !== resource) throw missing();
    return z
      .strictObject({ id: z.uuid(), version: z.int().positive() })
      .parse(frame.items[position - 1]);
  } catch {
    throw missing();
  }
}
type Follow = z.infer<typeof follow>;
export function resolve(previous: Query, change: Follow): Query {
  const { kind, category, keyword, ...fields } = change;
  const next: Record<string, unknown> = { ...previous, ...fields };
  if (previous.resource === "expenses" && fields.period && !fields.compareTo)
    delete next.compareTo;
  if (category !== undefined) {
    if (previous.resource !== "expenses") throw missing();
    if (category === null) delete next.category;
    else next.category = category;
  }
  if (keyword !== undefined) {
    if (previous.resource !== "notes") throw missing();
    if (keyword === null) delete next.keyword;
    else next.keyword = keyword;
  }
  const parsed = query.safeParse(next);
  if (!parsed.success) throw missing();
  return parsed.data;
}

// Only remember short, word-like filters. Skip the entire frame rather than widen a later search.
export function safeFrame(q: Query) {
  const label =
    q.resource === "expenses"
      ? q.category
      : q.resource === "notes"
        ? q.keyword
        : undefined;
  if (
    label &&
    (Object.entries(process.env).some(
      ([key, value]) =>
        /KEY|SECRET|PASSWORD|TOKEN/i.test(key) &&
        value &&
        label.includes(value),
    ) ||
      !/^[\p{L}\p{M}]{1,18}(?:[ -][\p{L}\p{M}]{1,18}){0,3}$/u.test(label) ||
      /password|secret|token|credential|bearer|api[ -]?key|पासवर्ड/i.test(label))
  )
    return null;
  return query.parse(q);
}
export async function converse(
  intent: Query | Follow,
  session: string,
  expires: Date,
) {
  const key = memoryKey(session);
  const ms = () => Math.min(ttl * 1000, expires.getTime() - Date.now());
  if (ms() <= 0) throw new Fault(401, "Session expired");
  // A unique marker prevents an in-flight answer from recreating cleared context.
  const marker = randomUUID();
  if (intent.kind === "query")
    await redis(() => memory.set(key, marker, "PX", ms(), "NX"));
  const prior = await redis(() => memory.get(key));
  let q: Query;
  if (intent.kind === "follow") {
    if (!prior) throw missing();
    try {
      q = resolve(query.parse(JSON.parse(prior).query), intent);
    } catch {
      throw missing();
    }
  } else q = intent;
  if (
    !(await db.session.findFirst({
      where: { hash: session, expires: { gt: new Date() } },
    }))
  ) {
    await clearMemory(session);
    throw new Fault(401, "Session expired");
  }
  const result = await answer(q);
  const frame = safeFrame(q);
  const remaining = ms();
  if (remaining <= 0) throw new Fault(401, "Session expired");
  const saved =
    prior &&
    (await redis(() =>
      memory.eval(
        `if redis.call("GET", KEYS[1]) ~= ARGV[1] then return 0 end
 if ARGV[2] == "" then return redis.call("DEL",KEYS[1]) end
 return redis.call("SET",KEYS[1],ARGV[2],"PX",ARGV[3])`,
        1,
        key,
        prior,
        frame
          ? JSON.stringify({
              revision: marker,
              query: frame,
              items: result.items.map(({ id, version }) => ({ id, version })),
            })
          : "",
        remaining,
      ),
    ));
  if (!saved)
    throw new Fault(
      409,
      "Conversation changed or expired. Please repeat the question.",
    );
  return result;
}
