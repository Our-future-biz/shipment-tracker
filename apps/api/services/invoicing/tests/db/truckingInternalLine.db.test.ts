import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";

// The internal line on a job's Costs against the invoicing database (Recheck 3, TC-1346): its real side is
// Trucking's own, so a push without a line (a POD voided before any statement) takes the row away, while a
// trip's row with an approved haulier invoice is still kept. Each test works in a company of its own.
// Runs only under `encore test` (INVOICING_DB_TESTS=1 encore test services/invoicing/tests/db).

import { db } from "../../db/db";
import { truckingLinesRepository } from "../../repositories/truckingLines.repository";
import { invoiceCostTable as c } from "../../schemas/invoiceCost.schema";
import { truckingBuyingRow } from "../../utils/truckingLines.utils";
import type { TruckingCostLine } from "../../interfaces/interfaces";

const line = (amount: number, over: Partial<TruckingCostLine> = {}): TruckingCostLine => ({
  chargeCode: "road_freight",
  description: "TCZ2026000008 · Internal road freight (Trucking)",
  qty: 1,
  unit: "consignment",
  unitPrice: amount,
  amount,
  currency: "CZK",
  vendor: "Trucking (internal)",
  haulierId: null,
  realAmount: amount,
  invoiceNumber: "",
  ...over,
});

const live = (companyId: string, shipmentId: string) =>
  db.select().from(c).where(and(eq(c.companyId, companyId), eq(c.shipmentId, shipmentId), isNull(c.deletedAt)));

describe("the internal line's real side is Trucking's own (TC-1346)", () => {
  it("goes when Trucking sends no line, and follows a new amount", async () => {
    const companyId = randomUUID();
    const shipmentId = randomUUID();
    const ref = `trucking:internal:${randomUUID()}`;
    await truckingLinesRepository.replace(companyId, shipmentId, ref, [truckingBuyingRow(line(4200))], []);
    expect((await live(companyId, shipmentId)).map((r) => r.realAmount)).toEqual(["4200.00"]);
    await truckingLinesRepository.replace(companyId, shipmentId, ref, [], []);
    expect(await live(companyId, shipmentId)).toEqual([]);
    await truckingLinesRepository.replace(companyId, shipmentId, ref, [truckingBuyingRow(line(4200))], []);
    await truckingLinesRepository.replace(companyId, shipmentId, ref, [truckingBuyingRow(line(4800))], []);
    const rows = await live(companyId, shipmentId);
    expect(rows.map((r) => [r.estAmount, r.realAmount])).toEqual([["4800.00", "4800.00"]]);
  });

  it("a trip's row with a real cost from a haulier invoice is still kept when its line goes", async () => {
    const companyId = randomUUID();
    const shipmentId = randomUUID();
    const ref = `trucking:trip:${randomUUID()}`;
    const trip = line(10000, { description: "LCZ2026000006 · Agreed price", vendor: "TEST Haulier", realAmount: undefined, invoiceNumber: undefined });
    await truckingLinesRepository.replace(companyId, shipmentId, ref, [truckingBuyingRow(trip)], []);
    const [row] = await live(companyId, shipmentId);
    await db.update(c).set({ realAmount: "9000.00", invoiceNumber: "FV TC2-118", received: true }).where(eq(c.id, row!.id));
    await truckingLinesRepository.replace(companyId, shipmentId, ref, [], []);
    expect((await live(companyId, shipmentId)).map((r) => [r.id, r.realAmount])).toEqual([[row!.id, "9000.00"]]);
  });
});
