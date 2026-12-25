import type { Entry, Prisma } from "@prisma/client";
import { z } from "zod";
import { db, claim, literal } from "./repositories.js";
import { selected } from "./memory.js";
import { bounds } from "./queries.js";
import { action, entry, Fault, modify, recurrence } from "./schema.js";
import { align, prepare } from "./schedule.js";
import { futureUTC } from "./reminderTime.js";
import { execute } from "./services.js";

type Edit = z.infer<typeof modify>;
type Data = z.infer<typeof entry>;
const stale = () =>
  new Fault(
    409,
    "Record changed or removed. Refresh the list and request a new preview.",
  );
function fields(row: Entry): Data {
  const title = row.title,
    dueAt = row.dueAt?.toISOString();
  switch (row.kind) {
    case "tasks":
      return {
        kind: row.kind,
        title,
        done: !!row.done,
        ...(dueAt ? { dueAt } : {}),
      };
    case "notes":
      return { kind: row.kind, title, body: row.body! };
    case "expenses":
      return {
        kind: row.kind,
        title,
        category: row.category!,
        currency: row.currency!,
        amountMinor: row.amountMinor!,
      };
    case "reminders":
      return {
        kind: row.kind,
        title,
        dueAt: dueAt!,
        ...(row.recurrence
          ? { recurrence: recurrence.parse(row.recurrence) }
          : {}),
      };
  }
}
export function normalize(data: Data): Data {
  if (data.kind !== "reminders") return data;
  const dueAt = futureUTC(data.dueAt);
  return {
    ...data,
    dueAt: data.recurrence
      ? align(new Date(dueAt), data.recurrence).toISOString()
      : dueAt,
  };
}
export function applyChanges(before: Data, edit: Edit) {
  if (edit.operation === "delete") return null;
  const { append, ...patch } = edit.changes!;
  if (append) {
    if (before.kind !== "notes")
      throw new Fault(422, "Only notes support appending.");
    patch.body = before.body + "\n" + append;
  }
  if (
    patch.amountMinor !== undefined &&
    before.kind === "expenses" &&
    before.currency !== "INR"
  )
    throw new Fault(422, "Only INR amounts can be edited here.");
  const next = { ...before, ...patch };
  const parsed = entry.safeParse(next);
  if (!parsed.success) throw new Fault(422, "Invalid fields for this record.");
  const result =
    patch.dueAt !== undefined || patch.recurrence !== undefined
      ? normalize(parsed.data)
      : parsed.data;
  if (JSON.stringify(result) === JSON.stringify(entry.parse(before)))
    throw new Fault(422, "No change requested.");
  return result;
}

export async function previewEdit(edit: Edit, session: string) {
  const { resource: kind, selector: s } = edit;
  if (
    (s.done !== undefined && kind !== "tasks") ||
    (s.category && kind !== "expenses")
  )
    throw new Fault(422, "Incompatible record filters.");
  const ref = s.position ? await selected(session, kind, s.position) : null;
  const range = s.period ? bounds(s.period, new Date()) : undefined;
  const match = {
    contains: literal(s.keyword ?? ""),
    mode: "insensitive" as const,
  };
  const matches = await db.entry.findMany({
    where: {
      kind,
      id: ref?.id ?? s.id,
      done: s.done,
      title: s.title
        ? { equals: literal(s.title), mode: "insensitive" }
        : undefined,
      category: s.category
        ? { equals: literal(s.category), mode: "insensitive" }
        : undefined,
      OR: s.keyword
        ? [{ title: match }, ...(kind === "notes" ? [{ body: match }] : [])]
        : undefined,
      ...(kind === "tasks" || kind === "reminders"
        ? { dueAt: range }
        : { createdAt: range }),
    },
    take: 6,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });
  const row = matches[0];
  if (ref && row?.version !== ref.version) throw stale();
  if (!row) throw new Fault(404, "No matching record. Check the ID or title.");
  if (matches.length > 1)
    return {
      type: "clarification" as const,
      message:
        "Several records match. Repeat your instruction with one exact ID.",
      matches: matches.slice(0, 5).map(({ id, title, dueAt, createdAt }) => ({
        id,
        title,
        dueAt,
        createdAt,
      })),
      hasMore: matches.length > 5,
    };
  const before = fields(row);
  return {
    kind: "modify" as const,
    operation: edit.operation,
    recordId: row.id,
    version: row.version,
    before,
    after: applyChanges(before, edit),
  };
}

const approved = z.strictObject({
  kind: z.literal("modify"),
  operation: z.enum(["update", "delete"]),
  recordId: z.uuid(),
  version: z.int().positive(),
  before: entry,
  after: entry.nullable(),
});
// This installation has a single owner. All valid logins share the owner's
// workspace. Proposal claims and contextual selections are private to a login.
export async function confirmAction(id: string, session: string) {
  const result = await db.$transaction(async (tx) => {
    if (
      !(await tx.session.findFirst({
        where: { hash: session, expires: { gt: new Date() } },
      }))
    )
      throw new Fault(401, "Session expired");
    const payload = await claim(id, session, tx);
    const change = approved.safeParse(payload);
    if (!change.success) {
      const create = entry.safeParse(payload);
      if (create.success)
        return {
          record: await tx.entry.create({
            data: prepare(normalize(create.data)),
          }),
        };
      return { external: action.parse(payload) };
    }
    const { recordId, version, before, after, operation } = change.data;
    const where = { id: recordId, kind: before.kind, version };
    const current = await tx.entry.findUnique({ where });
    if (!current) throw stale();
    if (operation === "delete" && !after) {
      if (!(await tx.entry.deleteMany({ where })).count) throw stale();
      return { record: { deleted: true, id: recordId } };
    }
    if (!after || after.kind !== before.kind) throw stale();
    const reset =
      after.kind === "reminders" &&
      before.kind === "reminders" &&
      (after.dueAt !== before.dueAt ||
        JSON.stringify(after.recurrence) !== JSON.stringify(before.recurrence));
    const data: Prisma.EntryUpdateManyMutationInput = {
      ...prepare(
        reset ? normalize(after) : after,
        reset ? undefined : (current.anchorDay ?? undefined),
      ),
      ...(reset ? { notifiedAt: null } : {}),
    };
    const [record] = await tx.entry.updateManyAndReturn({ where, data });
    if (!record) throw stale();
    return { record };
  });
  if (result.external) return execute(result.external, id);
  return result.record;
}
