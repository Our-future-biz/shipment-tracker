import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

// An accepted agent booking's charges on the job's Selling, against the invoicing database: once, however often Shipments'
// outbox sends them. Runs only under `encore test` (INVOICING_DB_TESTS=1 encore test services/invoicing/tests/db).
vi.mock("../../../../lib/shipmentRefs", () => ({ assertShipmentExists: async () => undefined }));
vi.mock("../../services/sellingStatusFollow", () => ({ statusesFollow: () => ({ after: async () => undefined, afterSet: async () => undefined, deliver: async () => undefined }) }));

import { sellingCostRepository } from "../../repositories/sellingCost.repository";
import { agentChargesService } from "../../services/agentCharges.service";

const charges = [
  { type: "revenue" as const, what: "Ocean freight", amount: 1250.5, currency: "EUR" },
  { type: "collectable" as const, what: "Origin charges", amount: 80, currency: "USD" },
];

describe("an agent booking's charges", () => {
  it("are added once, by two sends at one moment too, and a line deleted since does not come back", async () => {
    const [companyId, shipmentId, bookingId] = [randomUUID(), randomUUID(), randomUUID()];
    const sent = await Promise.all([agentChargesService.add(companyId, shipmentId, bookingId, charges), agentChargesService.add(companyId, shipmentId, bookingId, charges)]);
    expect(sent.map((s) => s.added).sort()).toEqual([0, 2]);
    const rows = await sellingCostRepository.listByShipmentId(shipmentId, companyId);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.invoice)).toMatchObject({ category: "ocean_freight", description: "Ocean freight", amount: "1250.50", currency: "EUR" });
    expect(rows.find((r) => !r.invoice)).toMatchObject({ description: "Collect for agent: Origin charges", amount: "80.00", currency: "USD" });
    for (const r of rows) await sellingCostRepository.writeUnlessInvoiced(r.id, companyId, shipmentId, { delete: true }, {});
    expect(await agentChargesService.add(companyId, shipmentId, bookingId, charges)).toEqual({ added: 0 });
    expect(await sellingCostRepository.listByShipmentId(shipmentId, companyId)).toEqual([]);
    // Another booking, and the same one in another company, are their own.
    expect(await agentChargesService.add(companyId, shipmentId, randomUUID(), charges)).toEqual({ added: 2 });
    expect(await sellingCostRepository.listByShipmentId(shipmentId, randomUUID())).toEqual([]);
  });

  it("follow an accepted change once, with a check that writes nothing, and before they were added too", async () => {
    const [companyId, shipmentId, bookingId, changeId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const now = [{ ...charges[0]!, amount: 1300 }, { type: "revenue" as const, what: "THC", amount: 40, currency: "EUR" }];
    const change = (check = false, id = changeId, of = bookingId, job = shipmentId) => agentChargesService.change(companyId, job, { bookingId: of, changeId: id }, charges, now, check);
    const amounts = async (job = shipmentId) => (await sellingCostRepository.listByShipmentId(job, companyId)).map((r) => [r.description, r.amount]).sort();
    await agentChargesService.add(companyId, shipmentId, bookingId, charges);
    expect(await change(true)).toEqual({ outcome: "written" });
    expect(await amounts()).toHaveLength(2);
    expect((await amounts())[1]).toEqual(["Ocean freight", "1250.50"]);
    await change();
    expect(await amounts()).toEqual([["Ocean freight", "1300.00"], ["THC", "40.00"]]);
    // Sent again by the outbox, or the booking's own charges late: nothing more is written.
    expect(await change()).toEqual({ outcome: "same" });
    expect(await agentChargesService.add(companyId, shipmentId, bookingId, charges)).toEqual({ added: 0 });
    expect(await amounts()).toHaveLength(2);
    // Another change of what no longer stands there is ours to enter.
    expect(await change(false, randomUUID())).toEqual({ outcome: "by_hand" });
    const [job, booked] = [randomUUID(), randomUUID()];
    await change(false, randomUUID(), booked, job);
    expect(await agentChargesService.add(companyId, job, booked, charges)).toEqual({ added: 0 });
    expect(await amounts(job)).toEqual([["Ocean freight", "1300.00"], ["THC", "40.00"]]);
  });
});
