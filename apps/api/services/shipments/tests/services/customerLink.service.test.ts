import { beforeEach, describe, expect, it, vi } from "vitest";

// A new customer link replaces the live one in the shipment's write turn, so two clicks at once take
// turns instead of the second breaking the one-live-link index. Run against stand-ins for the
// repositories and the shipments service (the race itself: tests/db/customerLink.db.test.ts).
const TX = vi.hoisted(() => ({ fake: "tx" }));
const shipments = vi.hoisted(() => ({
  getByIdForCompany: vi.fn(),
  writeTurn: vi.fn(async (_shipmentId: string, _companyId: string, work: (tx: unknown) => Promise<unknown>) => work(TX)),
}));
const links = vi.hoisted(() => ({ replace: vi.fn(), liveOf: vi.fn(), revoke: vi.fn(), liveByHash: vi.fn(), touchOpened: vi.fn() }));
const service = vi.hoisted(() => ({ mayChangeDetails: vi.fn(), customsStatusOf: vi.fn(), getById: vi.fn() }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({ invoicing: { invoiceProfileGet: vi.fn() } }));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: vi.fn() }));
vi.mock("../../../../lib/userNames", () => ({ userNames: async () => new Map([["u1", "Jana Nováková"]]) }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: shipments }));
vi.mock("../../repositories/shipmentCustomerLink.repository", () => ({ shipmentCustomerLinkRepository: links }));
vi.mock("../../repositories/container.repository", () => ({ containerRepository: { listByShipmentId: vi.fn() } }));
vi.mock("../../repositories/shipmentTrackingEvent.repository", () => ({ shipmentTrackingEventRepository: { listByShipmentId: vi.fn() } }));
vi.mock("../../services/tracking.service", () => ({ TRACKING_EVENTS_LIMIT: 500 }));
vi.mock("../../services/shipment.service", () => ({ shipmentService: service }));
vi.mock("../../lib/trackingTimeline", () => ({ buildTracking: () => ({ milestones: [] }) }));
const pods = vi.hoisted(() => ({ customerPodsOf: vi.fn(async () => [] as unknown[]) }));
vi.mock("../../services/customerPods", () => pods);
const bucket = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock("../../storage/attachmentBucket", () => ({ attachmentBucket: bucket }));

import { containerRepository } from "../../repositories/container.repository";
import { shipmentTrackingEventRepository } from "../../repositories/shipmentTrackingEvent.repository";
import { LINK_ASKS_PER_MINUTE, linkAskAllowed, newLinkToken } from "../../lib/customerLink";
import { customerLinkService } from "../../services/customerLink.service";

const SHIPMENT = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";
const ACTOR = { userID: "u1", companyID: "c1", role: "user" };
const NOW = new Date("2026-11-10T12:00:00Z");
const link = { id: "l1", createdAt: NOW, createdById: "u1", lastOpenedAt: null };

beforeEach(() => {
  vi.clearAllMocks();
  shipments.getByIdForCompany.mockResolvedValue({ id: SHIPMENT, status: "Booked", actualDeliveryDate: null, personInCharge: "", holidayCover: "" });
  service.mayChangeDetails.mockResolvedValue(true);
  links.replace.mockResolvedValue(link);
  links.liveOf.mockResolvedValue(link);
});

describe("a new customer link", () => {
  it("replaces the live one in the shipment's write turn", async () => {
    const { url } = await customerLinkService.create(SHIPMENT, ACTOR, NOW);
    expect(url).toMatch(/\/track\//);
    expect(shipments.writeTurn).toHaveBeenCalledWith(SHIPMENT, "c1", expect.any(Function));
    expect(links.replace).toHaveBeenCalledWith(TX, expect.objectContaining({ companyId: "c1", shipmentId: SHIPMENT, createdById: "u1", tokenHash: expect.any(String) }));
  });

  it("is refused before the turn to who may not change the details", async () => {
    service.mayChangeDetails.mockResolvedValue(false);
    await expect(customerLinkService.create(SHIPMENT, ACTOR, NOW)).rejects.toMatchObject({ code: "permission_denied" });
    expect(shipments.writeTurn).not.toHaveBeenCalled();
    expect(links.replace).not.toHaveBeenCalled();
  });
});

// Review of system-23: the customer's page is read with no login of the company's - or with a user's of
// another company - so it never fills the shipment's Booked Dimensions from a quote.
describe("the customer's page", () => {
  it("reads the shipment as its page shows it without filling its Booked Dimensions", async () => {
    const { token } = newLinkToken();
    links.liveByHash.mockResolvedValue({ id: "l1", companyId: "c1", shipmentId: SHIPMENT });
    const texts = Object.fromEntries(["jobNumber", "origin", "destination", "pcs", "typeOfPackages", "totalWeightTons", "totalGrossWeightKg"].map((k) => [k, ""]));
    shipments.getByIdForCompany.mockResolvedValue({ id: SHIPMENT, status: "Booked", actualDeliveryDate: null, personInCharge: "", holidayCover: "", ...texts });
    links.touchOpened.mockResolvedValue(undefined);
    vi.mocked(shipmentTrackingEventRepository.listByShipmentId).mockResolvedValue([]);
    vi.mocked(containerRepository.listByShipmentId).mockResolvedValue([]);
    service.customsStatusOf.mockResolvedValue("");
    service.getById.mockResolvedValue({ pcs: "5", typeOfPackages: "Pallet(s)", totalGrossWeightKg: "250" });
    await customerLinkService.publicStatus(token, NOW);
    expect(service.getById).toHaveBeenCalledExactlyOnceWith(SHIPMENT, "c1", { fillBookedDimensions: false });
  });
});

// Owl Council 3, S5: the PODs of our road deliveries, checked by our team, on the customer's page.
describe("the PODs on the customer's page", () => {
  const POD = { id: "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c0f", fileName: "POD TCZ2026000017.pdf", fileType: "application/pdf", storageKey: "s/abc", deliveredAt: "2026-11-09T10:00:00.000Z" };
  const open = () => {
    links.liveByHash.mockResolvedValue({ id: "l1", companyId: "c1", shipmentId: SHIPMENT });
    const texts = Object.fromEntries(["jobNumber", "origin", "destination", "pcs", "typeOfPackages", "totalWeightTons", "totalGrossWeightKg"].map((k) => [k, ""]));
    shipments.getByIdForCompany.mockResolvedValue({ id: SHIPMENT, status: "Booked", actualDeliveryDate: null, personInCharge: "", holidayCover: "", ...texts });
    links.touchOpened.mockResolvedValue(undefined);
    vi.mocked(shipmentTrackingEventRepository.listByShipmentId).mockResolvedValue([]);
    vi.mocked(containerRepository.listByShipmentId).mockResolvedValue([]);
    service.customsStatusOf.mockResolvedValue("");
    service.getById.mockResolvedValue({ pcs: "", typeOfPackages: "", totalGrossWeightKg: "" });
    pods.customerPodsOf.mockResolvedValue([POD]);
  };

  it("lists them by id, name and delivery time - never where the file is kept", async () => {
    open();
    const { token } = newLinkToken();
    const status = await customerLinkService.publicStatus(token, NOW);
    expect(pods.customerPodsOf).toHaveBeenCalledWith(SHIPMENT, "c1");
    expect(status.pods).toEqual([{ id: POD.id, fileName: POD.fileName, deliveredAt: POD.deliveredAt }]);
  });

  it("hands out a POD the page offers now, through a link that opens", async () => {
    open();
    const { token } = newLinkToken();
    bucket.download.mockResolvedValue(Buffer.from("pdf"));
    expect(await customerLinkService.podContent(token, POD.id.toUpperCase(), NOW)).toEqual({ fileName: POD.fileName, fileType: "application/pdf", buffer: Buffer.from("pdf") });
    expect(bucket.download).toHaveBeenCalledWith("s/abc");
  });

  it("hands out nothing for a POD no longer offered, a link that doesn't open, or a file gone from storage", async () => {
    open();
    const { token } = newLinkToken();
    expect(await customerLinkService.podContent(token, "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c99", NOW)).toBeNull();
    expect(await customerLinkService.podContent("not-a-token", POD.id, NOW)).toBeNull();
    links.liveByHash.mockResolvedValueOnce(null);
    expect(await customerLinkService.podContent(token, POD.id, NOW)).toBeNull();
    shipments.getByIdForCompany.mockResolvedValueOnce({ id: SHIPMENT, status: "Booked", actualDeliveryDate: "2026-09-01" });
    expect(await customerLinkService.podContent(token, POD.id, NOW)).toBeNull();
    bucket.download.mockRejectedValueOnce(new Error("gone"));
    expect(await customerLinkService.podContent(token, POD.id, NOW)).toBeNull();
  });
});

// SH31-3375: every ask of a link called Invoicing, the warehouse and Trucking and wrote "Last opened", however many came.
it("refuses a link asked too often, its page and its PODs alike, before anything else is read or written", async () => {
  const { token } = newLinkToken();
  links.liveByHash.mockResolvedValue({ id: "flooded", companyId: "c1", shipmentId: SHIPMENT });
  for (let i = 0; i < LINK_ASKS_PER_MINUTE; i++) linkAskAllowed("flooded");
  const refusal = { code: "resource_exhausted", message: "This page was opened too many times in a short while. Please wait a minute and try again." };
  await expect(customerLinkService.publicStatus(token, NOW)).rejects.toMatchObject(refusal);
  await expect(customerLinkService.podContent(token, "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c0f", NOW)).rejects.toMatchObject(refusal);
  expect(shipments.getByIdForCompany).not.toHaveBeenCalled();
  expect(pods.customerPodsOf).not.toHaveBeenCalled();
  expect(links.touchOpened).not.toHaveBeenCalled();
});
