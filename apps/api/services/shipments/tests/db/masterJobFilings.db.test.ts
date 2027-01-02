import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { world, EVA } = vi.hoisted(() => ({
  world: { boxes: [] as object[], warehouseDown: false },
  EVA: "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a13",
}));
vi.mock("~encore/clients", () => {
  const users = [{ id: EVA, name: "Eva", displayName: "Eva", email: "eva@test.cz" }];
  return {
    auth: {
      usersList: async () => ({ users }),
      userLookup: async ({ ids }: { ids: string[] }) => ({ users: users.filter((u) => ids.includes(u.id)) }),
      companyUsers: async () => ({ users }),
    },
    customers: { _internalCustomerRefs: async () => ({ customers: [] }) },
    invoicing: { openInvoiceCount: async () => ({ count: 0 }), _internalOpenInvoiceShipments: async () => ({ shipmentIds: [] }), _internalInvoicedShipments: async () => ({ shipmentIds: [] }), _internalMasterJobShipmentLeft: async () => ({}) },
    holidays: { _internalHolidaysNational: async () => ({ days: [] }) },
    trucking: {},
    quotes: {},
    warehouse: {
      _internalContainersOfMasterJobs: async () => ({ containers: [] }),
      _internalMasterJobBoxesStanding: async () => ({ boxes: [] }),
      _internalWarehouseBoxes: async () => {
        if (world.warehouseDown) throw new Error("down");
        return { boxes: world.boxes };
      },
    },
  };
});
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));
vi.mock("../../../../lib/companyUsers", async (original) => ({ ...(await original<object>()), userEmailOf: async () => "eva@test.cz" }));

import { db } from "../../db/db";
import { masterJobRepository } from "../../repositories/masterJob.repository";
import { masterJobHistoryRepository } from "../../repositories/masterJobHistory.repository";
import { coLoadingSailingTable } from "../../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable } from "../../schemas/coLoadingSailingShipment.schema";
import { masterJobFilingTable } from "../../schemas/masterJobFiling.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { shipmentTaskTable } from "../../schemas/shipmentTask.schema";
import { cutoffDismissalActionsService } from "../../services/cutoffDismissalActions.service";
import { masterJobService } from "../../services/masterJob.service";
import { masterJobCarrierPapersService } from "../../services/masterJobCarrierPapers.service";
import { masterJobFilingsService as service } from "../../services/masterJobFilings.service";
import { withFilingsSent } from "../../services/masterJobFilingsSent.service";

// The filings of a master job and the papers for its carrier against the shipments database (Council Outlay 17, step 8).

const BOX = "MSKU1234565";
const NOW = new Date("2026-12-30T10:00:00Z");
const SEA = { freightMode: "Sea Freight", tradeDirection: "Export", loadType: "Consolidation" };
const DATES = { vessel: "MSC ANNA", voyage: "445W", pol: "Hamburg", pod: "Shanghai", estimatedDeparture: "2027-01-12", siClosing: "2026-12-31", siClosingTime: "12:00", vgmClosing: "2027-01-08" };

beforeEach(() => {
  world.boxes = [];
  world.warehouseDown = false;
});

async function house(companyId: string, jobNumber: string, over: object = {}) {
  const [s] = await db.insert(shipmentTable).values({ companyId, jobNumber, customer: `Customer ${jobNumber}`, ...SEA, ...over }).returning();
  return s!;
}

async function setUp({ mj: over = {}, a: aOver = {}, b: bOver = {} }: { mj?: object; a?: object; b?: object } = {}) {
  const companyId = randomUUID();
  const mj = await masterJobRepository.createWithMczNumber(companyId, "", { ...SEA, ...DATES, ...over });
  const [a, b] = [await house(companyId, "CZLCL00000001", aOver), await house(companyId, "CZLCL00000002", bOver)];
  await masterJobService.linkShipments(mj.id, companyId, [a.id, b.id], EVA, { editor: { userID: EVA, role: "manager" } });
  return { companyId, mj, a, b, me: { userID: EVA, companyID: companyId, role: "manager" } };
}

const si = async (id: string, me: Parameters<typeof service.get>[1]) => (await service.get(id, me, NOW)).filings.find((f) => f.filing === "siClosing")!;
const ticks = async (shipmentId: string) =>
  (await db.select().from(shipmentTaskTable).where(and(eq(shipmentTaskTable.shipmentId, shipmentId), eq(shipmentTaskTable.completed, true), isNull(shipmentTaskTable.deletedAt)))).map((t) => t.taskKey);
const history = async (id: string, companyId: string) => (await masterJobHistoryRepository.page(id, companyId, 10, null, [])).filter((r) => r.field === "filing").map((r) => [r.subject, r.oldValue, r.newValue]);

describe("marking a filing as sent", () => {
  it("speaks for every shipment in the box: their checklists, their alerts, the history and the list", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    const ownWord = async () => (await db.select().from(shipmentTable).where(eq(shipmentTable.id, a.id)))[0]!.shippingInstructions;
    const before = await ownWord();
    await service.markSent(mj.id, me, "siClosing", NOW);
    expect(await si(mj.id, me)).toMatchObject({ state: "sent", sent: { byName: "Eva", late: false, shipments: 2 } });
    expect([await ticks(a.id), await ticks(b.id)]).toEqual([["exp_si_filed"], ["exp_si_filed"]]);
    expect(await history(mj.id, companyId)).toEqual([["SI", null, "Marked as sent · deadline 31.12.2026 12:00 · 2 shipments"]]);
    const stray = await house(companyId, "CZLCL00000009");
    const jobs = await withFilingsSent(companyId, [{ id: a.id, masterJobId: mj.id }, { id: stray.id, masterJobId: null }]);
    expect(jobs.map((j) => j.filed)).toEqual([["siClosing"], undefined]);
    // The customer's instruction to us is not touched (D20).
    expect(await ownWord()).toBe(before);
    // Again without a change: it stays as it was marked.
    await service.markSent(mj.id, me, "siClosing", new Date("2027-01-02T10:00:00Z"));
    expect(await history(mj.id, companyId)).toHaveLength(1);
    // A colleague is told who marked it.
    await expect(service.markSent(mj.id, { ...me, userID: randomUUID() }, "siClosing", NOW)).rejects.toThrow("Eva marked the SI");
    expect(await history(mj.id, companyId)).toHaveLength(1);
  });

  it("takes back its own ticks and no others", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    await db.insert(shipmentTaskTable).values({ companyId, shipmentId: a.id, taskKey: "exp_si_filed", completed: true, completedAt: NOW, completedById: EVA });
    await service.markSent(mj.id, me, "siClosing", NOW);
    const mark = (await si(mj.id, me)).sent!;
    await expect(service.takeBack(mj.id, me, "siClosing", randomUUID())).rejects.toThrow();
    await service.takeBack(mj.id, me, "siClosing", mark.id);
    expect([await ticks(a.id), await ticks(b.id)]).toEqual([["exp_si_filed"], []]);
    expect(await si(mj.id, me)).toMatchObject({ state: "open", sent: null });
    expect((await history(mj.id, companyId))[0]).toEqual(["SI", "Marked as sent 30.12.2026 by Eva", "Taken back"]);
    await expect(service.takeBack(mj.id, me, "siClosing", mark.id)).rejects.toThrow();
  });

  // Checked on 30 Dec 2026: a tick somebody set again by hand went with the mark.
  it("opens the ticks again of a shipment that leaves, by itself or to another master job, and never one a person set", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    const editor = { userID: EVA, role: "manager" };
    const c = await house(companyId, "CZLCL00000003");
    await masterJobService.linkShipments(mj.id, companyId, [c.id], EVA, { editor });
    await db.insert(shipmentTaskTable).values({ companyId, shipmentId: c.id, taskKey: "exp_si_filed", completed: true, completedAt: NOW, completedById: EVA });
    await service.markSent(mj.id, me, "siClosing", NOW);
    expect([await ticks(a.id), await ticks(b.id)]).toEqual([["exp_si_filed"], ["exp_si_filed"]]);
    await masterJobService.unlinkShipment(mj.id, companyId, b.id, EVA);
    // The SI of the next master job is another one: a is not on it as filed.
    const next = await masterJobRepository.createWithMczNumber(companyId, "", { ...SEA, ...DATES });
    await masterJobService.linkShipments(next.id, companyId, [a.id], EVA, { editor });
    await masterJobService.unlinkShipment(mj.id, companyId, c.id, EVA);
    expect([await ticks(a.id), await ticks(b.id), await ticks(c.id)]).toEqual([[], [], ["exp_si_filed"]]);
    // Back on it, its task is still for a person to tick.
    await masterJobService.linkShipments(mj.id, companyId, [b.id], EVA, { editor });
    expect(await ticks(b.id)).toEqual([]);
  });

  it("leaves the tick a person took off and set again after it, also when it was sent again meanwhile", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    await service.markSent(mj.id, me, "siClosing", NOW);
    const later = new Date(NOW.getTime() + 60_000);
    await db.update(shipmentTaskTable).set({ completedAt: later }).where(eq(shipmentTaskTable.shipmentId, a.id));
    const c = await house(companyId, "CZLCL00000003");
    await masterJobService.linkShipments(mj.id, companyId, [c.id], EVA, { editor: { userID: EVA, role: "manager" } });
    await service.markSent(mj.id, me, "siClosing", new Date(NOW.getTime() + 120_000));
    await service.takeBack(mj.id, me, "siClosing", (await si(mj.id, me)).sent!.id);
    expect([await ticks(a.id), await ticks(b.id), await ticks(c.id)]).toEqual([["exp_si_filed"], [], []]);
  });

  it("has to be sent again once another shipment comes on or the ship is another, and keeps the ticks to take back", async () => {
    const { companyId, mj, a, me } = await setUp();
    await service.markSent(mj.id, me, "siClosing", NOW);
    const c = await house(companyId, "CZLCL00000003");
    await masterJobService.linkShipments(mj.id, companyId, [c.id], EVA, { editor: { userID: EVA, role: "manager" } });
    expect(await si(mj.id, me)).toMatchObject({ state: "again", why: "CZLCL00000003 came into the box after it was sent" });
    expect((await withFilingsSent(companyId, [{ id: c.id, masterJobId: mj.id }]))[0]!.filed).toEqual([]);
    await service.markSent(mj.id, me, "siClosing", NOW);
    expect(await ticks(c.id)).toEqual(["exp_si_filed"]);
    expect(await db.select().from(masterJobFilingTable).where(and(eq(masterJobFilingTable.masterJobId, mj.id), isNull(masterJobFilingTable.deletedAt)))).toHaveLength(1);
    await service.takeBack(mj.id, me, "siClosing", (await si(mj.id, me)).sent!.id);
    expect([await ticks(a.id), await ticks(c.id)]).toEqual([[], []]);
  });

  it("no longer speaks for one left behind", async () => {
    const { companyId, mj, a, b, me } = await setUp();
    await service.markSent(mj.id, me, "siClosing", NOW);
    const [sailing] = await db.insert(coLoadingSailingTable).values({ companyId, serviceId: randomUUID(), vessel: "MSC ANNA", pol: "Hamburg", pod: "Shanghai", hub: "Shanghai", containerType: "40' HC", masterJobId: mj.id }).returning();
    await db.insert(coLoadingSailingShipmentTable).values({ companyId, sailingId: sailing!.id, shipmentId: b.id, loadState: "short_shipped" });
    const jobs = await withFilingsSent(companyId, [{ id: a.id, masterJobId: mj.id }, { id: b.id, masterJobId: mj.id }]);
    expect(jobs.map((j) => j.filed)).toEqual([["siClosing"], undefined]);
    expect((await si(mj.id, me)).state).toBe("again");
  });

  it("is refused to one who may not change the shipments, to another company, and for a filing there is none of", async () => {
    const { mj, me } = await setUp({ a: { personInCharge: "adam@test.cz" } });
    const user = { ...me, role: "user" };
    expect((await service.get(mj.id, user, NOW)).refusal).not.toBe("");
    await expect(service.markSent(mj.id, user, "siClosing", NOW)).rejects.toThrow();
    await expect(service.markSent(mj.id, { ...me, companyID: randomUUID() }, "siClosing", NOW)).rejects.toThrow("Master job not found");
    await expect(service.markSent(mj.id, me, "isfDeadline", NOW)).rejects.toThrow("has no ISF to send");
    await expect(service.markSent(mj.id, me, "closingDate", NOW)).rejects.toThrow("no filing");
  });

  it("leaves no missed cut-off to dismiss", async () => {
    const { mj, a, b, me } = await setUp({ mj: { siClosing: "2026-12-29" } });
    const dismiss = (id: string) => cutoffDismissalActionsService.dismiss(me, id, { cutoff: "siClosing", reason: "Agreed with the carrier" }, NOW);
    expect(await dismiss(b.id)).toBeTruthy();
    await service.markSent(mj.id, me, "siClosing", NOW);
    expect((await si(mj.id, me)).sent!.late).toBe(true);
    await expect(dismiss(a.id)).rejects.toThrow("not missed");
  });
});

describe("the next deadline on the list", () => {
  it("is the SI until it was sent, then the VGM", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    try {
      const { companyId, mj, me } = await setUp();
      const next = async () => (await masterJobService.get(mj.id, companyId)).masterJob.nextDeadline;
      expect(await next()).toMatchObject({ key: "siClosing", date: "2026-12-31", time: "12:00", state: "urgent" });
      await service.markSent(mj.id, me, "siClosing", NOW);
      expect(await next()).toMatchObject({ key: "vgmClosing" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the papers for the carrier", () => {
  it("gives the containers, the cargo of every shipment and the VGM the warehouse sent", async () => {
    const { companyId, mj, a, b } = await setUp({ a: { pcs: "10", totalWeightTons: "1.5", totalVolumeCbm: "4", cargoDescription: "Pumps", hsCode: "841370" } });
    await db.update(shipmentTable).set({ status: "Cancelled Shipment" }).where(eq(shipmentTable.id, b.id));
    await masterJobService.setContainers(mj.id, companyId, [{ containerNumber: BOX, sealNumber: "S1", type: "40' HC", shipmentIds: [a.id] }], EVA, { userID: EVA, role: "manager" });
    world.boxes = [{ number: "MSKU 1234565", vgmSent: { kg: 24350, by: "Eva", at: "2026-12-30T08:00:00.000Z" }, sentDiffers: false, gateOutAt: null }];
    const papers = await masterJobCarrierPapersService.get(mj.id, companyId);
    expect(papers.containers).toMatchObject([{ containerNumber: BOX, sealNumber: "S1", shipmentIds: [a.id], vgm: { kg: 24350, differs: false } }]);
    expect(papers.shipments[0]).toMatchObject({ jobNumber: "CZLCL00000001", cargoDescription: "Pumps", hsCode: "841370" });
    expect(papers.rows.map((r) => [r.shipmentId, r.counted, r.colli, r.weightKg])).toEqual([[a.id, true, 10, 1500], [b.id, false, expect.anything(), expect.anything()]]);
    world.warehouseDown = true;
    expect(await masterJobCarrierPapersService.get(mj.id, companyId)).toMatchObject({ warehouseRead: false, containers: [{ vgm: null }] });
    await expect(masterJobCarrierPapersService.get(mj.id, randomUUID())).rejects.toThrow("Master job not found");
  });
});
