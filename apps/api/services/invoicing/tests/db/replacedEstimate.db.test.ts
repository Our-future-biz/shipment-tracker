import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db } from "../../db/db";
import { replacedEstimates } from "../../lib/jobCostTotals";
import { invoiceCostRepository } from "../../repositories/invoiceCost.repository";
import { supplierInvoiceRepository } from "../../repositories/supplierInvoice.repository";
import { invoiceCostTable as c } from "../../schemas/invoiceCost.schema";

// A quote's estimate whose charge the master job has brought at its real cost (Council Outlay 17, R2): no supplier's
// invoice is waited for it any more - on Accounts Payable's Expected list, the managers' Money tab and the supplier's
// What we owe - and the database's rule is the one the job's totals go by. Runs only under `encore test`
// (INVOICING_DB_TESTS=1 encore test services/invoicing/tests/db).

const MSC = "5b1c9c1e-7f0e-4a7e-9d6c-0f3a1b2c3d4e";
const REF = () => `master:${randomUUID()}:${randomUUID()}`;
const cost = async (companyId: string, shipmentId: string, over: Partial<typeof c.$inferInsert>) =>
  (await db.insert(c).values({ companyId, shipmentId, category: "ocean_freight", vendor: "MSC", supplierCustomerId: MSC, estCurrency: "EUR", realCurrency: "EUR", ...over }).returning())[0]!;
const quote = { estAmount: "800.00", sourceQuoteNumber: "QCZLCL1" };

describe("a quote's estimate the master job has brought at its real cost", () => {
  it("is expected from nobody any more, on every list, and only that one", async () => {
    const companyId = randomUUID();
    const [job, other] = [randomUUID(), randomUUID()];
    await cost(companyId, job, quote);
    const byHand = await cost(companyId, job, { estAmount: "60.00", category: "ocean_freight" });
    const customs = await cost(companyId, job, { ...quote, estAmount: "50.00", category: "customs" });
    const elsewhere = await cost(companyId, other, quote);
    const expected = async () => ({
      list: (await supplierInvoiceRepository.expectedLines(companyId, 50)).map((r) => r.id).sort(),
      groups: (await supplierInvoiceRepository.expectedGroups(companyId)).jobs.map((g) => [g.ownerId, Number(g.amount), g.lines]).sort(),
      money: (await supplierInvoiceRepository.expectedLinesOfShipments(companyId, [job, other])).map((r) => r.id).sort(),
      owed: (await invoiceCostRepository.openExpected(companyId, MSC, [], 50)).map((r) => r.id).sort(),
      owedGroups: (await invoiceCostRepository.openExpectedByShipment(companyId, MSC)).map((g) => [g.shipmentId, Number(g.amount), g.lines]).sort(),
    });
    expect((await expected()).list).toHaveLength(4);
    // The box's estimate replaces nothing.
    const box = await cost(companyId, job, { sourceMasterJobRef: REF(), estAmount: "900.00" });
    expect((await expected()).list).toHaveLength(4);
    await db.insert(c).values({ ...box, id: randomUUID(), sourceMasterJobRef: REF(), realAmount: "0.00" });
    const left = [byHand.id, customs.id, elsewhere.id].sort();
    const groups = [[job, 110, 2], [other, 800, 1]].sort();
    expect(await expected()).toEqual({ list: left, groups, money: left, owed: left, owedGroups: groups });
  });

  it("is the same rows the job's totals leave out", async () => {
    const companyId = randomUUID();
    const shares: Partial<typeof c.$inferInsert>[] = [
      { realAmount: "914.00" }, { realAmount: "0.00" }, { estAmount: "900.00" }, { realAmount: "914.00", category: "customs" }, { realAmount: "914.00", deletedAt: new Date() }, { realAmount: "914.00", category: "" },
      { realAmount: "-50.00" }, { realAmount: "914.00", category: "other", description: "Seal Fee " },
    ];
    const lines: Partial<typeof c.$inferInsert>[] = [quote, { ...quote, realAmount: "790.00" }, { ...quote, category: "" }, { estAmount: "60.00" }, { ...quote, category: "customs" }, { ...quote, category: "other", description: "seal fee" }, { ...quote, category: "other", description: "Fumigation" }];
    for (const s of shares) {
      const job = randomUUID();
      await cost(companyId, job, { ...s, sourceMasterJobRef: REF() });
      for (const l of lines) await cost(companyId, job, l);
      const rows = await invoiceCostRepository.listByShipmentIds(companyId, [job]);
      const out = replacedEstimates(rows);
      const byTotals = rows.filter((r) => !r.sourceMasterJobRef && r.realAmount === null && !out.has(r)).map((r) => r.id).sort();
      expect((await supplierInvoiceRepository.expectedLinesOfShipments(companyId, [job])).map((r) => r.id).sort(), JSON.stringify(s)).toEqual(byTotals);
    }
  });
});
