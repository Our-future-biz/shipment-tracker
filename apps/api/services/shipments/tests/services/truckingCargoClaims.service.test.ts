import { beforeEach, expect, it, vi } from "vitest";

// The cargo claims of Trucking's consignments (Council Outlay 16, step 3): road jobs only, the deadlines from the
// consignment's own delivery, in the words of Shipments → Managers with the haulier for the carrier.
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
const repo = vi.hoisted(() => ({ claims: vi.fn(), jobs: vi.fn(), limits: vi.fn() }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: { claimJobsByIds: repo.jobs } }));
vi.mock("../../repositories/shipmentClaim.repository", () => ({ shipmentClaimRepository: { openCargoClaimsByShipmentIds: repo.claims } }));
vi.mock("../../services/claimTimeLimits.service", () => ({ claimTimeLimitsService: { of: repo.limits } }));

import { GENERAL_PRACTICE, TIME_LIMITS_OFF } from "../../lib/claimTimeLimits";
import { truckingCargoClaimsService } from "../../services/truckingCargoClaims.service";

const ROAD = "11111111-1111-4111-8111-111111111111";
const SEA = "22222222-2222-4222-8222-222222222222";
const job = (id: string, freightMode: string) => ({ id, tradeDirection: "Import", freightMode, department: "", actualDeliveryDate: "2026-11-01", actualArrival: "2026-10-20" });
const claim = (id: string, shipmentId: string, over = {}) => ({ id, shipmentId, createdAt: new Date("2026-11-10T09:00:00Z"), status: "open", cargoState: "Damaged", note: "", claimAmount: null, claimCurrency: "", noticeDate: null, lateNoticeConfirmedAt: null, ...over });
const NOW = new Date("2026-11-18T10:00:00Z");
const of = (consignments: { id: string; shipmentId: string; deliveredAt: string | null }[]) => truckingCargoClaimsService.of("c1", consignments, [], NOW);

beforeEach(() => {
  vi.clearAllMocks();
  repo.claims.mockResolvedValue([claim("k1", ROAD), claim("k2", SEA)]);
  repo.jobs.mockResolvedValue([job(ROAD, "Road Freight"), job(SEA, "Sea Freight")]);
  repo.limits.mockResolvedValue({ enabled: true, limits: GENERAL_PRACTICE });
});

it("count from the consignment's own delivery, not the job's, and leave out a sea job's", async () => {
  expect(await of([{ id: "A", shipmentId: ROAD, deliveredAt: "2026-11-16T10:00:00Z" }, { id: "B", shipmentId: ROAD, deliveredAt: "2026-11-09T10:00:00Z" }, { id: "C", shipmentId: ROAD, deliveredAt: null }, { id: "D", shipmentId: SEA, deliveredAt: "2026-11-09T10:00:00Z" }])).toEqual([
    { consignmentId: "A", claimId: "k1", text: "Cargo claim: haulier not notified · notice by 23.11.", urgent: false },
    { consignmentId: "B", claimId: "k1", text: "Cargo claim: haulier not notified, notice deadline 16.11. passed", urgent: true },
    { consignmentId: "C", claimId: "k1", text: "Cargo claim: haulier not notified", urgent: false },
  ]);
  expect(repo.jobs).toHaveBeenCalledWith("c1", [ROAD, SEA]);
});

it("say a notice was late by the consignment's own delivery, until a manager confirms that the insurer knows", async () => {
  const asked = [{ id: "A", shipmentId: ROAD, deliveredAt: "2026-11-09T10:00:00Z" }];
  repo.claims.mockResolvedValue([claim("k1", ROAD, { noticeDate: "2026-11-17" })]);
  expect(await of(asked)).toEqual([{ consignmentId: "A", claimId: "k1", text: "Cargo claim: haulier notified late, 17.11. instead of 16.11. · a manager confirms the insurer knows", urgent: true }]);
  repo.claims.mockResolvedValue([claim("k1", ROAD, { noticeDate: "2026-11-17", lateNoticeConfirmedAt: NOW })]);
  expect(await of(asked)).toEqual([]);
});

it("say only how long the claim is open while the time limits are off", async () => {
  repo.limits.mockResolvedValue(TIME_LIMITS_OFF);
  expect((await of([{ id: "A", shipmentId: ROAD, deliveredAt: "2026-11-16T10:00:00Z" }])).every((t) => /open since 10\.11\./.test(t.text) && !t.urgent)).toBe(true);
});

it("read no job and no limits when there is no claim; a claim nobody filled in is none", async () => {
  repo.claims.mockResolvedValue([claim("k1", ROAD, { cargoState: "" })]);
  expect(await of([{ id: "A", shipmentId: ROAD, deliveredAt: null }, { id: "X", shipmentId: "not-a-uuid", deliveredAt: null }])).toEqual([]);
  expect(repo.claims).toHaveBeenCalledWith("c1", [ROAD]);
  expect(repo.jobs).not.toHaveBeenCalled();
});

it("refuse a delivery time that is no moment, plainly and before anything is read", async () => {
  for (const deliveredAt of ["yesterday", "2026-13-45T10:00:00Z"]) {
    await expect(of([{ id: "A", shipmentId: ROAD, deliveredAt }])).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining("delivery time") });
  }
  expect(repo.claims).not.toHaveBeenCalled();
});
