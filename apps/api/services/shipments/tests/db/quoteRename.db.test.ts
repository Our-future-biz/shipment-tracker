import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";

vi.mock("~encore/clients", () => ({ auth: {}, customers: {}, invoicing: {}, quotes: {} }));
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));

import { db } from "../../db/db";
import { shipmentRepository } from "../../repositories/shipment.repository";
import { shipmentTable } from "../../schemas/shipment.schema";
import { shipmentAuditTable } from "../../schemas/shipmentAudit.schema";

// SH31-6245, SH31-6246 against the shipments database: a renamed quote leaves the Sales Reference of an invoiced and of
// a deleted shipment alone, and they are still found by the quote's new number. Runs only under `encore test`
// (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

const FROM = "QCZLCL20261228002";
const TO = "QCZFCL20261228002";

it("moves a rename to the live, not invoiced shipments of the quote alone, once", async () => {
  const companyId = randomUUID();
  const add = async (jobNumber: string, over: Partial<typeof shipmentTable.$inferInsert> = {}) => {
    const [row] = await db.insert(shipmentTable).values({ companyId, jobNumber, tradeDirection: "Import", salesNumber: FROM, invoicingStatus: "Not Invoiced", ...over }).returning();
    return row!.id;
  };
  const live = await add("CZ00000001");
  const invoiced = await add("CZ00000002", { invoicingStatus: "Invoiced" });
  const deleted = await add("CZ00000003", { deletedAt: new Date() });
  const billedPartly = await add("CZ00000004");
  await add("CZ00000001", { companyId: randomUUID() });
  const referenceOf = async (id: string) => (await db.select().from(shipmentTable).where(eq(shipmentTable.id, id)))[0]!.salesNumber;

  expect((await shipmentRepository.quoteRenameCandidates(companyId, FROM, TO)).sort()).toEqual([live, billedPartly].sort());
  // The one with an open invoice is left out by who asks; a deleted or Invoiced id is not taken even when sent.
  const ids = [live, invoiced, deleted];
  expect(await shipmentRepository.followQuoteRename(companyId, FROM, TO, randomUUID(), ids)).toEqual(["CZ00000001"]);
  expect(await shipmentRepository.followQuoteRename(companyId, FROM, TO, randomUUID(), ids)).toEqual([]);
  expect([await referenceOf(live), await referenceOf(invoiced), await referenceOf(deleted), await referenceOf(billedPartly)]).toEqual([TO, FROM, FROM, FROM]);
  expect(await db.select().from(shipmentAuditTable).where(and(eq(shipmentAuditTable.companyId, companyId), eq(shipmentAuditTable.field, "salesNumber")))).toHaveLength(1);
  // The quote still knows them all, by its new number.
  expect((await shipmentRepository.liveBySalesNumber(companyId, TO)).map((s) => s.id).sort()).toEqual([live, invoiced, billedPartly].sort());
});
