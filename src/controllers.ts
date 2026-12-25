import type { RequestHandler } from "express";
import { z } from "zod";
import { action, entry, kind, Fault, modify } from "./schema.js";
import { db, entries } from "./repositories.js";
import { interpret, ownGoogleEmail, googleStatus } from "./services.js";
import { previewEdit, confirmAction, normalize } from "./management.js";
import { converse } from "./memory.js";
export const workspaceStatus: RequestHandler = async (req, res) => {
  res.json(await googleStatus());
};
const uuid = z.uuid();
export const list: RequestHandler = async (req, res) => {
  res.json(
    await entries.list(
      kind.parse(req.params.kind),
      z.coerce
        .number()
        .int()
        .min(0)
        .max(100000)
        .default(0)
        .parse(req.query.skip),
    ),
  );
};
export const get: RequestHandler = async (req, res) => {
  res.json(
    await entries.get(kind.parse(req.params.kind), uuid.parse(req.params.id)),
  );
};
export const save: RequestHandler = async (req, res) => {
  const data = normalize(
    entry.parse({
      ...z.record(z.string(), z.unknown()).parse(req.body),
      kind: req.params.kind,
    }),
  );
  if (req.method === "POST") res.status(201).json(await entries.create(data));
  else res.json(await entries.replace(uuid.parse(req.params.id), data));
};
export const remove: RequestHandler = async (req, res) => {
  if (req.get("X-Confirm") !== req.params.id)
    throw new Fault(428, "Set X-Confirm to the entry ID");
  await entries.remove(kind.parse(req.params.kind), uuid.parse(req.params.id));
  res.sendStatus(204);
};
export const preview: RequestHandler = async (req, res) => {
  if (
    req.path === "/commands" &&
    typeof req.body?.text === "string" &&
    /^(?:yes|ok(?:ay)?|confirm(?: it)?|approve(?: it)?|do it|go ahead|haan|han|हाँ|हां|कर दो|kar do)[.!\s]*$/iu.test(
      req.body.text.trim(),
    )
  ) {
    throw new Fault(
      422,
      "Chat cannot approve actions. Review the proposal and use its confirmation endpoint.",
    );
  }
  const payload =
    req.path === "/actions"
      ? z.union([action, modify]).parse(req.body)
      : req.path === "/voice"
        ? await interpret(
            z
              .instanceof(Buffer)
              .refine((b) => b.length > 0)
              .parse(req.body),
            req.get("content-type")?.split(";")[0],
          )
        : await interpret(
            z
              .strictObject({ text: z.string().trim().min(1).max(4000) })
              .parse(req.body).text,
          );
  if (payload.kind === "query" || payload.kind === "follow") {
    res.json(await converse(payload, res.locals.session, res.locals.expires));
    return;
  }
  if (
    payload.kind === "modify" &&
    req.path === "/commands" &&
    payload.selector.id &&
    !req.body.text.toLowerCase().includes(payload.selector.id.toLowerCase())
  ) {
    throw new Fault(
      422,
      "Supply the exact record ID or select a position from your list.",
    );
  }
  if (payload.kind === "email" && payload.to === "me") {
    payload.to = z
      .email()
      .regex(/^[\x21-\x7e]+$/)
      .parse(await ownGoogleEmail());
  }
  const proposed =
    payload.kind === "modify"
      ? await previewEdit(payload, res.locals.session)
      : payload.kind === "reminders"
        ? normalize(payload)
        : payload;
  if ("type" in proposed) {
    res.status(422).json(proposed);
    return;
  }
  const row = await db.proposal.create({
    data: {
      payload: proposed,
      session: res.locals.session,
      expires: new Date(Date.now() + 300000),
    },
  });
  res
    .status(202)
    .json({ id: row.id, expires: row.expires, payload: row.payload });
};
export const confirm: RequestHandler = async (req, res) => {
  const id = uuid.parse(req.params.id);
  z.strictObject({ confirm: z.literal(true) }).parse(req.body);
  res.json(await confirmAction(id, res.locals.session));
};
export const history: RequestHandler = async (req, res) => {
  const entryId = uuid.parse(req.params.id);
  res.json(
    await db.recordAudit.findMany({
      where: { entryId },
      orderBy: { id: "desc" },
      take: 100,
    }),
  );
};
