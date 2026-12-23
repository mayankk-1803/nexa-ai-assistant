import { PrismaClient, Kind } from "@prisma/client";
import { z } from "zod";
import { entry, Fault } from "./schema.js";
export const db = new PrismaClient();
type Data = z.infer<typeof entry>;
export const entries = {
  list: (kind: Kind, skip: number) =>
    db.entry.findMany({
      where: { kind },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take: 50,
    }),
  get: (kind: Kind, id: string) =>
    db.entry.findUniqueOrThrow({ where: { id, kind } }),
  create: (data: Data) => db.entry.create({ data }),
  replace: (id: string, data: Data) =>
    db.entry.update({
      where: { id, kind: data.kind },
      data: { dueAt: null, notifiedAt: null, ...data },
    }),
  remove: (kind: Kind, id: string) => db.entry.delete({ where: { id, kind } }),
};
export async function claim(id: string, session: string) {
  const [row] = await db.proposal.updateManyAndReturn({
    where: { id, session, used: false, expires: { gt: new Date() } },
    data: { used: true },
  });
  if (!row) throw new Fault(409, "Confirmation unavailable");
  return row.payload;
}
