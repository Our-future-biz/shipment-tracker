import { and, eq, isNull, sql } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import type { coLoadingAgentChangeTable } from "../schemas/coLoadingAgentChange.schema";
import type { coLoadingAgentChargeTable } from "../schemas/coLoadingAgentCharge.schema";
import type { coLoadingAgentFileTable } from "../schemas/coLoadingAgentFile.schema";

/** Who acts, as a record keeps them. */
export type By = { id: string; name: string };
/** How what the agent asked for ends: we accept or refuse it, or the agent takes it back. */
export type Answer = { status: "accepted"; afterInvoicing?: boolean } | { status: "refused"; refusedReason: string } | { status: "withdrawn" };
/** The tables of what the agent asks for that all end the same way. */
type AskedTable = typeof coLoadingAgentChangeTable | typeof coLoadingAgentChargeTable | typeof coLoadingAgentFileTable;

/** The columns an answer writes: who decided and when, but for one taken back. */
export const answerColumns = <A extends { status: string }>(answer: A, by: By, at: Date) => ({ ...answer, ...(answer.status === "withdrawn" ? {} : { decidedById: by.id, decidedByName: by.name, decidedAt: at }), updatedAt: at });

/** Settles one that waits and is as the page showed it (`expected`), in the caller's transaction when given; false when it is not. */
export async function settleAsked(table: AskedTable, id: string, companyId: string, expected: string, answer: Answer, by: By, on: Pick<Tx, "update"> = db): Promise<boolean> {
  // The three tables have these columns alike; Drizzle's types take one at a time.
  const t = table as typeof coLoadingAgentChargeTable;
  const rows = await on
    .update(t)
    .set(answerColumns(answer, by, new Date()))
    .where(and(eq(t.companyId, companyId), isNull(t.deletedAt), eq(t.id, id), eq(t.status, "waiting"), sql`date_trunc('milliseconds', ${t.updatedAt}) = ${expected}::timestamptz`))
    .returning({ id: t.id });
  return rows.length > 0;
}
