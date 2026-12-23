import { z } from "zod";
export const kind = z.enum(["tasks", "notes", "expenses", "reminders"]);
const title = z.string().trim().min(1).max(300);
const body = z.string().trim().min(1).max(8000);
const dueAt = z.iso.datetime({ offset: true });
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
  z.strictObject({ kind: z.literal("reminders"), title, dueAt }),
]);
export const action = z.union([
  entry,
  z.strictObject({
    kind: z.literal("email"),
    to: z.email().regex(/^[\x21-\x7e]+$/),
    subject: title.regex(/^[^\r\n]+$/),
    body,
  }),
  z
    .strictObject({ kind: z.literal("event"), title, start: dueAt, end: dueAt })
    .refine((v) => Date.parse(v.end) > Date.parse(v.start)),
  z.strictObject({ kind: z.literal("drive"), title, body }),
  z.strictObject({
    kind: z.literal("sheet"),
    spreadsheetId: z.string().regex(/^[\w-]+$/),
    values: z.array(title).min(1).max(50),
  }),
  z.strictObject({ kind: z.literal("workflow"), body }),
]);
export type Action = z.infer<typeof action>;
export class Fault extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
