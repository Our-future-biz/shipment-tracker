import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

// The B/L line of a linked import record is born with the note its shipment gives a waiting line (WHC-1259), since
// the follow never rewrites a line that is already waiting. The paths that rebuild the release gates - a new
// operation type from the shipment, a new direction - built it as an unlinked record's ("original or telex
// awaited"), and it stayed so. Its reads and writes are replaced: no database, no Encore runtime.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("encore.dev/config", () => ({ secret: () => () => "test-secret" }));
vi.mock("~encore/clients", () => ({}));
vi.mock("encore.dev/pubsub", () => ({ Topic: class { publish = vi.fn(); } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => null }));
vi.mock("../db/db", () => ({ db: { transaction: async (fn: (tx: unknown) => unknown) => fn({}) } }));
const { findById, conditionalUpdate } = vi.hoisted(() => ({ findById: vi.fn(), conditionalUpdate: vi.fn() }));
vi.mock("../repositories/gateMovement.repository", () => ({
  gateMovementRepository: { findById, conditionalUpdate },
  hasStamp: vi.fn(() => false),
  hasStampSql: {},
  overrideClearedWithLine: vi.fn(),
}));
vi.mock("../repositories/warehouseRecords.repository", () => ({ dockSlotRepository: { followCustomer: vi.fn() }, containerRepository: {} }));
vi.mock("./warehouseStockSync", () => ({ syncStockForMovement: vi.fn(async () => undefined), syncStockForMovements: vi.fn(async () => undefined) }));
vi.mock("./users", () => ({ userName: vi.fn(async () => "Eva"), isManager: vi.fn(() => false) }));

import { rebuiltGatesSql } from "./gateMovement.service";
import { warehouseImportService } from "./warehouseImport.service";
import { BL_GATE } from "./releaseLines";
import { PICKUP_PIN_GATE } from "./pickupPin";

const COMPANY = "c0c0c0c0-0000-4000-8000-000000000000";
const SHIPMENT = "11111111-1111-4111-8111-111111111111";
const MOVEMENT = "33333333-3333-4333-8333-333333333333";
const AWAITED_FROM_SHIPMENT = "the shipment's own original, telex release or delivery order awaited — recorded in Shipments";

type Line = { g: string; s: string; note: string };

describe("the B/L line of a linked import record whose release gates are rebuilt", () => {
  beforeEach(() => vi.clearAllMocks());

  it("waits with the shipment's note when the Load Type changes in Shipments, the stored Pick-up PIN line kept once", async () => {
    // Imported from an FCL shipment: no B/L line yet, the Pick-up PIN line waiting.
    const m = {
      id: MOVEMENT,
      shipmentId: SHIPMENT,
      handling: "Import",
      visit: "výdej",
      operationType: "FCL stripping",
      customsMode: "SCP",
      shipmentCustomsMode: "SCP",
      customsStatus: "Paperwork Verified",
      impRelease: null,
      leftAt: null,
      events: [],
      transportLegs: [],
      updatedAt: new Date("2026-12-15T09:00:00.000Z"),
      releaseGates: [
        { g: "Delivery order + PIN from carrier", s: "Pending", note: "—" },
        { g: "Customs", s: "Pending", note: "Paperwork Verified" },
        { g: "Charges", s: "OK", note: "—" },
        { g: "Storage settled", s: "Pending", note: "—" },
        { g: "Interchange signed", s: "Pending", note: "gate out pass" },
        { g: "Empty return planned", s: "Pending", note: "depot slot + receipt stops the detention clock" },
        { g: PICKUP_PIN_GATE, s: "Pending", note: "PIN not checked yet" },
      ],
    };
    findById.mockResolvedValue(m);
    conditionalUpdate.mockResolvedValue({ ...m });
    // Load Type changed to Consolidation in Shipments; no originals, telex release or delivery order yet.
    const shipment = { id: SHIPMENT, tradeDirection: "Import", loadType: "Consolidation", freightMode: "Sea Freight", customsProcedure: "SCP", customsStatus: "Paperwork Verified" };

    await warehouseImportService.followShipment(MOVEMENT, COMPANY, shipment as never);

    const [, , changes] = conditionalUpdate.mock.calls[0]!;
    expect(changes.operationType).toBe("LCL consolidation");
    const gates = changes.releaseGates as Line[];
    expect(gates.find((g) => g.g === BL_GATE)).toEqual({ g: BL_GATE, s: "Pending", note: AWAITED_FROM_SHIPMENT });
    expect(gates.filter((g) => g.g === PICKUP_PIN_GATE)).toEqual([{ g: PICKUP_PIN_GATE, s: "Pending", note: "PIN not checked yet" }]);
  });

  it("waits with the shipment's note when the direction changes, adding no Pick-up PIN line of its own", () => {
    const gatesOf = (linked: boolean) => JSON.parse(String(new PgDialect().sqlToQuery(rebuiltGatesSql("Import", "LCL consolidation", "Paperwork Verified", linked)).params[0])) as Line[];
    expect(gatesOf(true).find((g) => g.g === BL_GATE)?.note).toBe(AWAITED_FROM_SHIPMENT);
    expect(gatesOf(false).find((g) => g.g === BL_GATE)?.note).toBe("original or telex awaited");
    expect(gatesOf(true).some((g) => g.g === PICKUP_PIN_GATE)).toBe(false);
  });
});
