import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import { db } from "../../db/db";
import { coLoadingSailingRepository } from "../../repositories/coLoadingSailing.repository";
import { coLoadingServiceTable } from "../../schemas/coLoadingService.schema";
import { coLoadingSailingTable } from "../../schemas/coLoadingSailing.schema";
import { shipmentTable } from "../../schemas/shipment.schema";

// The Warehouse column of a sailing's Linked shipments, against the shipments database: a user of a company that
// never had a warehouse switch sees it, with the state Warehouse Concept gives of each linked shipment. The
// warehouse's own answer is a stand-in with no switch in it, as the real one has none. Runs only under the
// Encore test runner (SHIPMENTS_DB_TESTS=1, services/shipments/tests/db).
const { states } = vi.hoisted(() => ({ states: vi.fn() }));
vi.mock("~encore/clients", () => ({
  fx: {},
  invoicing: {},
  warehouseConcept: { _internalWarehouseStates: states },
}));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: async (companyID: string) => ({ userID: "svc", companyID, role: "user" }) }));

import { coLoadingSailingService } from "../../services/coLoadingSailing.service";

const JANA = { id: randomUUID(), name: "Jana Nová" };

describe("the Warehouse column of Linked shipments", () => {
  it("shows the Warehouse column to a user of a company with no switch, with each linked shipment's state", async () => {
    const companyId = randomUUID();
    const [service] = await db.insert(coLoadingServiceTable).values({ companyId, name: `Import ${randomUUID().slice(0, 8)}`, serviceName: "ISHA", direction: "import", mode: "sea_lcl" }).returning();
    const [sailing] = await db
      .insert(coLoadingSailingTable)
      .values({ companyId, serviceId: service!.id, vessel: "WEEK 51", voyage: "", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC" })
      .returning();
    const [shipment] = await db.insert(shipmentTable).values({ companyId, jobNumber: `CZLCL${randomUUID().slice(0, 8)}`, tradeDirection: "Import" }).returning();
    expect(await coLoadingSailingRepository.link(sailing!.id, [shipment!.id], companyId, JANA, () => "")).toBe("linked");
    const received = { shipmentId: shipment!.id, state: "received", waitingFor: [], movementId: "m-1", ref: "WCZ2026121601", at: "2026-12-16T08:00:00.000Z", shortColli: 0, more: 0, measured: { weighedKg: null, weighedVariancePct: null, weighedFlagged: false, remeasured: null }, storage: null, box: null, stillAtHub: false, payment: "not_asked", collection: "unknown" };
    states.mockResolvedValue({ states: [received], tolerancePct: 5 });

    const box = await coLoadingSailingService.utilization(sailing!.id, companyId);

    expect(states).toHaveBeenCalledWith({ shipmentIds: [shipment!.id] });
    expect(box).toMatchObject({ warehouseShown: true, tolerancePct: 5 });
    expect(box.rows.map((r) => [r.shipmentId, r.warehouse])).toEqual([[shipment!.id, received]]);
  });
});
