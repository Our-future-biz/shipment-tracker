import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock test WHC-1905: accepting or setting aside a charge of an ARCHIVED gate record is refused as
// archived, not as a record of another shipment. Its reads are replaced: no database, no Encore runtime.
const { err } = vi.hoisted(() => ({ err: (code: string) => (msg: string) => Object.assign(new Error(msg), { code }) }));
vi.mock("encore.dev/api", () => ({
  api: (_o: unknown, h: unknown) => h,
  APIError: { invalidArgument: err("invalid_argument"), notFound: err("not_found"), failedPrecondition: err("failed_precondition"), permissionDenied: err("permission_denied"), unavailable: err("unavailable") },
}));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({ invoicing: {}, shipments: {}, auth: {} }));
const { findByIdAny, itemsFor } = vi.hoisted(() => ({ findByIdAny: vi.fn(), itemsFor: vi.fn() }));
vi.mock("../repositories/gateMovement.repository", () => ({ gateMovementRepository: { findByIdAny, findById: vi.fn(async () => null) } }));
vi.mock("./gateMovement.service", () => ({ gateMovementService: { itemsFor } }));
vi.mock("./warehouseSwitch.service", () => ({ warehouseSwitchService: { switched: vi.fn(async () => true) } }));
vi.mock("./users", () => ({ userName: vi.fn(async () => "Eva") }));

import { chargesToBillService } from "./chargesToBill.service";

const COMPANY = "c0c0c0c0-0000-4000-8000-000000000000";
const SHIPMENT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const MOVEMENT = "33333333-3333-4333-8333-333333333333";

describe("a charge of an archived gate record", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is refused as archived when accepted or set aside", async () => {
    findByIdAny.mockResolvedValue({ id: MOVEMENT, shipmentId: SHIPMENT, deletedAt: new Date("2026-12-01T10:00:00Z") });
    const archived = { code: "failed_precondition", message: "The gate record is archived" };
    await expect(chargesToBillService.accept(COMPANY, "u1", SHIPMENT, MOVEMENT, "storage")).rejects.toMatchObject(archived);
    await expect(chargesToBillService.dismiss(COMPANY, "u1", SHIPMENT, MOVEMENT, "storage", { how: "waived", reason: "TEST" }, "manager")).rejects.toMatchObject(archived);
    expect(findByIdAny).toHaveBeenCalledWith(MOVEMENT, COMPANY);
    expect(itemsFor).not.toHaveBeenCalled();
  });

  it("of another shipment, or unknown, is still not found", async () => {
    const notOfIt = { code: "not_found", message: "This gate record is not of the shipment" };
    findByIdAny.mockResolvedValue({ id: MOVEMENT, shipmentId: OTHER, deletedAt: new Date() });
    await expect(chargesToBillService.accept(COMPANY, "u1", SHIPMENT, MOVEMENT, "storage")).rejects.toMatchObject(notOfIt);
    findByIdAny.mockResolvedValue(null);
    await expect(chargesToBillService.dismiss(COMPANY, "u1", SHIPMENT, MOVEMENT, "storage", {}, "manager")).rejects.toMatchObject(notOfIt);
  });
});
