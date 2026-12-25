import { z } from "zod";
export const kind = z.enum(["tasks", "notes", "expenses", "reminders"]);
const title = z.string().trim().min(1).max(300);
const body = z.string().trim().min(1).max(8000);
const dueAt = z.iso.datetime({ offset: true });
export const recurrence = z.union([
  z.enum(["daily", "weekly", "monthly"]),
  z.strictObject({
    weekdays: z
      .array(z.int().min(1).max(7))
      .min(1)
      .max(7)
      .transform((a) => [...new Set(a)].sort()),
  }),
]);
export const entry = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("tasks"),
    title,
    done: z.boolean().default(false),
    dueAt: dueAt.optional(),
  }),
  z.strictObject({ kind: z.literal("notes"), title, body }),
  z.strictObject({
    kind: z.literal("expenses"),
    title,
    amountMinor: z.int().positive().max(2147483647),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .default("INR"),
    category: title,
  }),
  z.strictObject({
    kind: z.literal("reminders"),
    title,
    dueAt,
    recurrence: recurrence.optional(),
  }),
]);
export const action = z.union([
  entry,
  z.strictObject({
    kind: z.literal("email"),
    to: z.union([z.literal("me"), z.email().regex(/^[\x21-\x7e]+$/)]),
    subject: title.regex(/^[^\r\n]+$/),
    body,
  }),
  z
    .strictObject({ kind: z.literal("event"), title, start: dueAt, end: dueAt })
    .refine((v) => Date.parse(v.end) > Date.parse(v.start)),
  z.strictObject({ kind: z.literal("drive"), title, body }),
  z.strictObject({ kind: z.literal("folder"), title }),
  z.strictObject({ kind: z.literal("spreadsheet"), title }),
  z.strictObject({
    kind: z.literal("sheet"),
    spreadsheetId: z.string().regex(/^[\w-]+$/),
    values: z.array(title).min(1).max(50),
  }),
  z.strictObject({ kind: z.literal("workflow"), body }),
]);
export type Action = z.infer<typeof action>;
const period = z.union([
  z.enum([
    "today",
    "yesterday",
    "tomorrow",
    "week",
    "lastWeek",
    "month",
    "lastMonth",
    "all",
  ]),
  z
    .strictObject({ from: z.iso.date(), to: z.iso.date() })
    .refine(
      (r) => r.from <= r.to && r.from >= "1900-01-01" && r.to < "9999-12-31",
    ),
]);
const common = {
  kind: z.literal("query"),
  language: z.enum(["en", "hi", "hinglish"]),
  period: period.default("all"),
};
export const query = z.discriminatedUnion("resource", [
  z.strictObject({
    ...common,
    resource: z.literal("tasks"),
    status: z.enum(["pending", "completed", "all"]).default("all"),
  }),
  z.strictObject({
    ...common,
    resource: z.literal("reminders"),
    status: z.enum(["upcoming", "overdue", "all"]).default("all"),
  }),
  z.strictObject({
    ...common,
    resource: z.literal("notes"),
    keyword: title.optional(),
  }),
  z.strictObject({
    ...common,
    resource: z.literal("expenses"),
    category: title.optional(),
    compareTo: period.optional(),
  }),
]);
export type Query = z.infer<typeof query>;
export const follow = z.strictObject({
  kind: z.literal("follow"),
  language: common.language,
  period: period.optional(),
  compareTo: period.optional(),
  category: title.nullable().optional(),
  keyword: title.nullable().optional(),
  status: z
    .enum(["pending", "completed", "upcoming", "overdue", "all"])
    .optional(),
});
const selector = z
  .strictObject({
    id: z.uuid().optional(),
    position: z.int().min(1).max(50).optional(),
    title: title.optional(),
    keyword: title.optional(),
    category: title.optional(),
    done: z.boolean().optional(),
    period: period.optional(),
  })
  .refine(
    (s) =>
      Object.keys(s).length > 0 &&
      (!(s.position || s.id) || Object.keys(s).length === 1) &&
      s.period !== "all",
  );
const changes = z
  .strictObject({
    title: title.optional(),
    done: z.boolean().optional(),
    body: body.optional(),
    append: body.optional(),
    amountMinor: z.int().positive().max(2147483647).optional(),
    category: title.optional(),
    dueAt: dueAt.optional(),
    recurrence: recurrence.optional(),
  })
  .refine((c) => Object.keys(c).length > 0 && !(c.body && c.append));
export const modify = z
  .strictObject({
    kind: z.literal("modify"),
    resource: kind,
    selector,
    operation: z.enum(["update", "delete"]),
    changes: changes.optional(),
  })
  .refine((m) => (m.operation === "update") === !!m.changes);
export const command = z.union([query, follow, modify, action]);
export class Fault extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
