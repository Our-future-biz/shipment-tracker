import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("~encore/clients", () => ({ auth: {}, customers: {}, invoicing: {}, quotes: {}, warehouse: { _internalPickupPlates: async () => ({ jobs: [] }) } }));
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));

import { eq } from "drizzle-orm";
import { db } from "../../db/db";
import { shipmentTable } from "../../schemas/shipment.schema";
import { shipmentClaimTable } from "../../schemas/shipmentClaim.schema";
import { shipmentClaimRepository } from "../../repositories/shipmentClaim.repository";
import { claimService } from "../../services/claim.service";

// Which shipments have a claim still open, against the shipments database (Review 5, M3): Warehouse's
// retention erases a driver's name, ID characters and signature for every shipment this does not return, so a claim
// still running must keep its shipment here - and a closed, deleted or other company's claim must not. Runs only under
// `encore test` (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

// Each with its own job number: one company's job numbers are unique.
let jobs = 0;
const newShipment = async (companyId: string) => {
  jobs += 1;
  const [row] = await db.insert(shipmentTable).values({ companyId, jobNumber: `CZ${String(jobs).padStart(8, "0")}`, tradeDirection: "Import" }).returning();
  return row!.id;
};
const claim = (companyId: string, shipmentId: string, kind: "cargo" | "cost", status: string, deletedAt: Date | null = null) =>
  db.insert(shipmentClaimTable).values({ companyId, shipmentId, kind, status: status as "open", deletedAt });

describe("the shipments with a claim still open", () => {
  it("are those with a live cargo claim open, notified or with the insurer, or a claim on costs open - of the caller's company only", async () => {
    const company = randomUUID();
    const other = randomUUID();
    const ids = {
      cargoOpen: await newShipment(company),
      notified: await newShipment(company),
      withInsurer: await newShipment(company),
      costOpen: await newShipment(company),
      settled: await newShipment(company),
      costAccepted: await newShipment(company),
      deleted: await newShipment(company),
      none: await newShipment(company),
      otherCompany: await newShipment(other),
    };
    await claim(company, ids.cargoOpen, "cargo", "open");
    await claim(company, ids.cargoOpen, "cargo", "withdrawn");
    await claim(company, ids.notified, "cargo", "notified");
    await claim(company, ids.withInsurer, "cargo", "with_insurer");
    await claim(company, ids.costOpen, "cost", "open");
    await claim(company, ids.settled, "cargo", "settled");
    await claim(company, ids.costAccepted, "cost", "accepted");
    await claim(company, ids.deleted, "cargo", "open", new Date());
    await claim(other, ids.otherCompany, "cargo", "open");

    const open = await claimService.shipmentsWithOpenClaims(company, [...Object.values(ids), "not-a-uuid"]);
    expect(open.sort()).toEqual([ids.cargoOpen, ids.notified, ids.withInsurer, ids.costOpen].sort());
    // The other company's open claim is its own: asked as that company, it is there.
    expect(await claimService.shipmentsWithOpenClaims(other, [ids.otherCompany])).toEqual([ids.otherCompany]);
    expect(await claimService.shipmentsWithOpenClaims(company, [])).toEqual([]);
    // With `closedSince` one closed since then counts too, an older one does not (Trucking's retention, Owl Council 4, K24).
    await db.update(shipmentClaimTable).set({ closedAt: new Date("2026-06-01T10:00:00Z") }).where(eq(shipmentClaimTable.shipmentId, ids.settled));
    expect(await claimService.shipmentsWithOpenClaims(company, [ids.settled, ids.none], new Date("2026-05-01T00:00:00Z"))).toEqual([ids.settled]);
    expect(await claimService.shipmentsWithOpenClaims(company, [ids.settled, ids.none], new Date("2026-07-01T00:00:00Z"))).toEqual([]);
  });
});

describe("the job's Claim field", () => {
  it("is Yes while any claim of the job is open, whatever is filled in on it, and No once none is", async () => {
    const company = randomUUID();
    const id = await newShipment(company);
    const flag = async () => (await shipmentClaimRepository.syncShipmentFlag(id, company))!.after;
    expect(await flag()).toBe("No");
    // Nothing on it but the day the insurer was told; then not even that.
    const [row] = await db.insert(shipmentClaimTable).values({ companyId: company, shipmentId: id, kind: "cargo", insurerNotifiedOn: "2026-12-26" }).returning();
    expect(await flag()).toBe("Yes");
    await shipmentClaimRepository.updateClaim(row!.id, id, company, { insurerNotifiedOn: null });
    expect(await flag()).toBe("Yes");
    await shipmentClaimRepository.updateClaim(row!.id, id, company, { status: "withdrawn" });
    expect(await flag()).toBe("No");
  });
});
