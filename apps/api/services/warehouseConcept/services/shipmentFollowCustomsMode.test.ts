import { beforeEach, describe, expect, it, vi } from "vitest";

// The shipment's customs procedure the follow keeps for the "differs from shipment" mark is bookkeeping, not a change
// of the record: after the deploy that added it every linked record holds none, and the first catch-up reported all of
// them as changed (and re-synced their stock, and reloaded them in the list). Its reads and writes are replaced: no
// database, no Encore runtime.
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("../db/db", () => ({ db: {} }));
const { shipmentGet, dueForShipmentFollow, setShipmentCustomsMode, markShipmentChecked, conditionalUpdate, followShipment } = vi.hoisted(() => ({
  shipmentGet: vi.fn(),
  dueForShipmentFollow: vi.fn(),
  setShipmentCustomsMode: vi.fn(),
  markShipmentChecked: vi.fn(async () => undefined),
  conditionalUpdate: vi.fn(),
  followShipment: vi.fn(async () => null),
}));
vi.mock("~encore/clients", () => ({ shipments: { shipmentGet } }));
vi.mock("../repositories/gateMovement.repository", () => ({
  gateMovementRepository: { dueForShipmentFollow, setShipmentCustomsMode, markShipmentChecked, conditionalUpdate },
  overrideClearedWithLine: vi.fn(),
}));
vi.mock("../repositories/shipmentOutbox.repository", () => ({ shipmentOutboxRepository: {} }));
vi.mock("./gateParties.service", () => ({ gatePartiesService: { follow: vi.fn() } }));
vi.mock("./warehouseSwitch.service", () => ({ warehouseSwitchService: { of: vi.fn(async () => ({ mode: "live" })) } }));
vi.mock("./customsClearedBy", () => ({ clearedBy: vi.fn() }));
vi.mock("./warehouseImport.service", () => ({ warehouseImportService: { followShipment } }));

import { followAll } from "./shipmentFollow.service";
import type { ServiceActor } from "../../../lib/outbox/serviceIdentity";

const COMPANY = "c0c0c0c0-0000-4000-8000-000000000000";
const SHIPMENT = "11111111-1111-4111-8111-111111111111";
const MOVEMENT = "33333333-3333-4333-8333-333333333333";

/** A linked open export record that holds what its shipment holds, but for the procedure kept: none yet. */
const record = () => ({
  id: MOVEMENT,
  shipmentId: SHIPMENT,
  handling: "Export",
  visit: "příjem",
  impRelease: null,
  leftAt: null,
  gateIn: null,
  loadInDate: "",
  events: [],
  shipmentCheckedAt: null,
  shipmentCustomsMode: null,
  customer: "Acme s.r.o.",
  customerContact: "Jana",
  jobNumber: "CZLCL2026001",
  etaWarehouse: "2026-12-20",
  closingDate: "2026-12-22",
  customsStatus: "Paperwork Verified",
  releaseGates: [],
  dangerousGoods: null,
  unNumber: "",
  departureMrn: "",
  departureMrnBy: "",
});
const shipment = {
  id: SHIPMENT,
  customsStatus: "Paperwork Verified",
  customsProcedure: "T1",
  mrn: "",
  closingDate: "2026-12-22",
  etaWarehouse: "2026-12-20",
  customer: "Acme s.r.o.",
  customerPic: "Jana",
  jobNumber: "CZLCL2026001",
  warehouseReceivedDate: "",
  warehouseReleasedDate: "",
  dangerous: "",
  cargoDimensions: [],
};

describe("the shipment's customs procedure kept by the follow", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is written, but a catch-up does not count, re-sync or reload the record for it", async () => {
    dueForShipmentFollow.mockResolvedValueOnce([record()]).mockResolvedValueOnce([]);
    shipmentGet.mockResolvedValue({ shipment });
    setShipmentCustomsMode.mockResolvedValue({ ...record(), shipmentCustomsMode: "T1" });
    const onChanged = vi.fn(async () => undefined);

    const out = await followAll(COMPANY, {} as ServiceActor, onChanged);

    expect(setShipmentCustomsMode).toHaveBeenCalledWith(MOVEMENT, COMPANY, "T1");
    expect(out).toEqual({ read: 1, changed: 0, notRead: 0, more: false });
    expect(onChanged).toHaveBeenCalledWith([]);
    expect(conditionalUpdate).not.toHaveBeenCalled();
    // Still marked read now, as a record with nothing to take.
    expect(markShipmentChecked).toHaveBeenCalledWith([MOVEMENT], COMPANY, expect.any(Date));
  });
});
