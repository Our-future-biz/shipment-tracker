import { randomUUID } from "node:crypto";
import { APIError } from "encore.dev/api";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { containerVgm, customsUnloadRefusal, exportGateOutIssues, gateOutRefusal, hasTransitMrn, sealDiffers, stripStartRefusal, vgmSendRefusal } from "../services/containerSeam";

// Owl Council 2, step 10, the seam: the customs step before an import box is stripped (C7), the VGM
// from the stuffed houses (C13 / W7), what an export box may not leave without (C5), and the Master
// Job as the box's one record with the seal sent back (L7 / W9).

const boxes = vi.hoisted(() => ({ list: [] as unknown[], sealBack: vi.fn(), fail: false }));
vi.mock("~encore/clients", async () => ({
  shipments: {
    shipmentUpdate: vi.fn(async () => ({})),
    shipmentGet: vi.fn((await import("./shipmentFakes")).getShipment),
    _internalCoLoadingSailingsOf: vi.fn(async () => ({ sailings: [] })),
    _internalCoLoadingPlanningShare: vi.fn(async () => ({ planningVolumePct: 85 })),
    _internalMasterJobBoxes: vi.fn(async ({ ids, mczNumbers }: { ids?: string[]; mczNumbers?: string[] }) => {
      if (boxes.fail) throw new Error("down");
      return { masterJobs: (boxes.list as { id: string; mczNumber: string }[]).filter((b) => ids?.includes(b.id) || mczNumbers?.includes(b.mczNumber)) };
    }),
    _internalMasterJobSealBack: boxes.sealBack,
  },
  invoicing: (await import("./shipmentFakes")).invoicingFake,
  auth: (await import("./authFake")).authFake([]),
}));

import { containerService } from "../services/container.service";
import { warehouseRecordsService as records } from "../services/warehouseRecords.service";
import { warehouseImportService } from "../services/warehouseImport.service";
import { gateMovementService } from "../services/gateMovement.service";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { reweighService } from "../services/reweigh.service";
import { CUSTOMS_CLEARED } from "../services/customs";

const user = randomUUID();
const MRN = "26CZ51000012345678";

describe("the customs step before stripping (C7)", () => {
  const box = { direction: "Unloading", strippingStartedAt: null, seal: "MSC123456" };
  it("says how customs let us unload, and the seal as it arrived", () => {
    expect(customsUnloadRefusal(box, { how: "officer", sealArrived: "MSC 123 456" })).toEqual({ values: { how: "officer", t1Mrn: "", sealArrived: "MSC 123 456", note: "" } });
    expect(customsUnloadRefusal(box, {})).toEqual({ refused: expect.stringMatching(/Say how customs/) });
    expect(customsUnloadRefusal(box, { how: "officer" })).toEqual({ refused: expect.stringMatching(/seal as it arrived/) });
    // A box that came unsealed while its papers name a seal is a difference too: customs is asked.
    expect(customsUnloadRefusal(box, { how: "cleared", sealArrived: "none" })).toEqual({ refused: expect.stringMatching(/not the one on the papers/) });
    expect(customsUnloadRefusal({ ...box, seal: "" }, { how: "cleared", sealArrived: "none" })).toMatchObject({ values: { how: "cleared", sealArrived: "none" } });
  });

  it("takes a T1 MRN only in its format", () => {
    expect(customsUnloadRefusal(box, { how: "officer", sealArrived: "MSC123456", t1Mrn: " 26cz51000012345678 " })).toMatchObject({ values: { t1Mrn: MRN } });
    expect(customsUnloadRefusal(box, { how: "officer", sealArrived: "MSC123456", t1Mrn: "T1-4711" })).toEqual({ refused: expect.stringMatching(/is not an MRN/) });
  });

  it("asks what customs said when the seal on the door is not the one on the papers", () => {
    expect(sealDiffers("MSC123456", "msc 123-456")).toBe(false);
    expect(sealDiffers("MSC123456", "MSC999999")).toBe(true);
    expect(sealDiffers("", "MSC999999")).toBe(false);
    expect(customsUnloadRefusal(box, { how: "officer", sealArrived: "MSC999999" })).toEqual({ refused: expect.stringMatching(/^The seal on the door \(MSC999999\) is not the one on the papers — say what customs said about it$/) });
    expect(customsUnloadRefusal(box, { how: "officer", sealArrived: "MSC999999", note: "Officer Novák checked the box, seal replaced at Hamburg" })).toMatchObject({ values: { sealArrived: "MSC999999" } });
  });

  it("is for an import box, before its stripping", () => {
    expect(customsUnloadRefusal({ ...box, direction: "Loading" }, { how: "officer", sealArrived: "x" })).toEqual({ refused: expect.stringMatching(/import container/) });
    expect(customsUnloadRefusal({ ...box, strippingStartedAt: new Date() }, { how: "officer", sealArrived: "x" })).toEqual({ refused: expect.stringMatching(/has started/) });
    expect(stripStartRefusal({ direction: "Unloading", customsUnloadAt: null })).toMatch(/Record the customs step first/);
    expect(stripStartRefusal({ direction: "Unloading", customsUnloadAt: new Date() })).toBeNull();
    expect(stripStartRefusal({ direction: "Loading", customsUnloadAt: null })).toBeNull();
  });
});

describe("the VGM from the houses (C13 / W7)", () => {
  const none = { tareKg: null, dunnageKg: null, vgmSentAt: null, vgmSentBy: "", vgmSentKg: null };
  const houses = [
    { movementId: "a", ref: "WCZ1", gateKg: 1000, reweighKg: 1062 },
    { movementId: "b", ref: "WCZ2", gateKg: 500, reweighKg: null },
  ];
  it("adds up the re-weighs, a house not re-weighed at its gate weight, with dunnage and tare", () => {
    const v = containerVgm({ ...none, tareKg: 2300, dunnageKg: 120 }, houses);
    expect(v).toMatchObject({ cargoKg: 1562, dunnageKg: 120, tareKg: 2300, vgmKg: 3982, notReweighed: 1, sent: null, sentDiffers: false });
    expect(v.houses.map((h) => [h.ref, h.kg, h.source])).toEqual([
      ["WCZ1", 1062, "reweigh"],
      ["WCZ2", 500, "gate"],
    ]);
    expect(containerVgm(none, houses).vgmKg).toBeNull();
  });

  it("knows when the box weighs another figure than was sent", () => {
    const sent = { ...none, tareKg: 2300, dunnageKg: 120, vgmSentAt: new Date("2026-11-26T09:00:00Z"), vgmSentBy: "Eva", vgmSentKg: 3982 };
    expect(containerVgm(sent, houses)).toMatchObject({ sent: { kg: 3982, by: "Eva" }, sentDiffers: false });
    expect(containerVgm(sent, houses.slice(0, 1))).toMatchObject({ vgmKg: 3482, sentDiffers: true });
  });

  it("is sent for an export box with something stuffed and its tare known", () => {
    const v = containerVgm({ ...none, tareKg: 2300 }, houses);
    expect(vgmSendRefusal({ direction: "Loading", gateOutAt: null }, v)).toBeNull();
    expect(vgmSendRefusal({ direction: "Unloading", gateOutAt: null }, v)).toMatch(/export container/);
    expect(vgmSendRefusal({ direction: "Loading", gateOutAt: new Date() }, v)).toMatch(/gone out/);
    expect(vgmSendRefusal({ direction: "Loading", gateOutAt: null }, containerVgm(none, houses))).toMatch(/tare/);
    expect(vgmSendRefusal({ direction: "Loading", gateOutAt: null }, containerVgm({ ...none, tareKg: 2300 }, []))).toMatch(/Nothing is stuffed/);
  });
});

describe("what an export box may not leave without (C5, C13)", () => {
  const sentVgm = containerVgm({ tareKg: 2300, dunnageKg: 0, vgmSentAt: new Date(), vgmSentBy: "Eva", vgmSentKg: 3300 }, [{ movementId: "a", ref: "WCZ1", gateKg: 1000, reweighKg: null }]);
  const house = (over = {}) => ({ ref: "WCZ1", handling: "Export", customsMode: "SCP", customsStatus: CUSTOMS_CLEARED, departureMrn: MRN, mrn: "", ...over });

  it("is nothing for a box whose VGM is sent and whose houses are cleared with an export MRN", () => {
    expect(exportGateOutIssues(sentVgm, [house()])).toEqual([]);
    // The MRN typed at the gate counts when none came from the shipment.
    expect(exportGateOutIssues(sentVgm, [house({ departureMrn: "", mrn: MRN })])).toEqual([]);
  });

  it("names each thing missing", () => {
    const notSent = containerVgm({ tareKg: 2300, dunnageKg: 0, vgmSentAt: null, vgmSentBy: "", vgmSentKg: null }, []);
    expect(exportGateOutIssues(notSent, [house({ departureMrn: "", customsStatus: "Paperwork Verified" }), house({ ref: "WCZ2", departureMrn: "T1-77" })])).toEqual([
      "The VGM is not sent",
      "WCZ1: no export MRN",
      "WCZ1: not cleared for export (Paperwork Verified)",
      'WCZ2: the export MRN "T1-77" is not a valid MRN',
    ]);
    const changed = containerVgm({ tareKg: 2300, dunnageKg: 0, vgmSentAt: new Date(), vgmSentBy: "Eva", vgmSentKg: 9999 }, []);
    expect(exportGateOutIssues(changed, [])).toEqual(["The VGM was sent as 9,999 kg; the box now weighs 2,300 kg — send it again"]);
  });

  it("asks nothing of a domestic house, a carnet, and no clearance of a house in transit", () => {
    expect(exportGateOutIssues(sentVgm, [house({ handling: "Domestic", departureMrn: "", customsStatus: "" })])).toEqual([]);
    expect(exportGateOutIssues(sentVgm, [house({ customsMode: "ATA Carnet", departureMrn: "", customsStatus: "" })])).toEqual([]);
    expect(exportGateOutIssues(sentVgm, [house({ customsMode: "T1", customsStatus: "Under Customs Clearance" })])).toEqual([]);
    expect(exportGateOutIssues(sentVgm, [house({ customsMode: "T1", departureMrn: "", customsStatus: "Under Customs Clearance" })])).toEqual(["WCZ1: no export MRN"]);
  });

  // (The two copied cases below pinned "no export MRN": the line now says why the MRN on the position does not count, CU30-2199.)
  it("does not take an MRN copied from the shipment as a T1 house's transit document (S3-03)", () => {
    const t1 = { customsMode: "T1", customsStatus: "Under Customs Clearance" };
    expect(exportGateOutIssues(sentVgm, [house({ ...t1, departureMrnBy: "Shipments" })])).toEqual([expect.stringMatching(/^WCZ1: no transit MRN — the one copied from the shipment/)]);
    expect(exportGateOutIssues(sentVgm, [house({ ...t1, departureMrnBy: "Jana Nová (Shipments)" })])).toEqual([expect.stringMatching(/^WCZ1: no transit MRN/)]);
    // A valid MRN typed at the gate passes, in either field.
    expect(exportGateOutIssues(sentVgm, [house({ ...t1, departureMrnBy: "Shipments", mrn: MRN })])).toEqual([]);
    expect(exportGateOutIssues(sentVgm, [house({ ...t1, departureMrnBy: "Eva Clerk" })])).toEqual([]);
    // A cleared export house still leaves under the declaration's MRN copied from the shipment.
    expect(exportGateOutIssues(sentVgm, [house({ departureMrnBy: "Shipments" })])).toEqual([]);
  });

  it("knows a transit MRN for the T1 gate-out hard stop", () => {
    expect(hasTransitMrn({ mrn: MRN })).toBe(true);
    expect(hasTransitMrn({ mrn: "T1 follows" })).toBe(false);
    expect(hasTransitMrn({ mrn: "", departureMrn: MRN, departureMrnBy: "Eva Clerk" })).toBe(true);
    expect(hasTransitMrn({ mrn: "", departureMrn: MRN, departureMrnBy: "Shipments" })).toBe(false);
    expect(hasTransitMrn({ mrn: "—", departureMrn: "" })).toBe(false);
  });

  it("lets a manager send the box anyway, with a reason", () => {
    expect(gateOutRefusal([], false, undefined)).toBeNull();
    expect(gateOutRefusal(["The VGM is not sent"], false, "a reason")).toEqual({ denied: expect.stringMatching(/A manager can let it go with a reason/) });
    expect(gateOutRefusal(["The VGM is not sent"], true, "ok")).toEqual({ refused: expect.stringMatching(/Give the reason/) });
    expect(gateOutRefusal(["The VGM is not sent"], true, "VGM sent by the carrier's portal")).toBeNull();
  });
});

describe("the seam in the warehouse (database)", () => {
  beforeEach(() => {
    boxes.list = [];
    boxes.fail = false;
    boxes.sealBack.mockReset();
  });

  it("strips an import box only after the customs step - the stamp and the first tally tick alike", async () => {
    const c = randomUUID();
    const [r] = await warehouseImportService.importShipments(c, user, [randomUUID()]);
    const box = await records.createContainer(c, { number: "MSKU 123 456-5", equipment: "40' HC", direction: "Unloading", seal: "MSC123456" }, user);
    await containerService.addPositions(box.id, c, user, [r!.movementId!]);
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await expect(containerService.stamp(box.id, c, user, "user", "strippingStart")).rejects.toThrow(/Record the customs step first/);
    await expect(containerService.tally(box.id, c, user, "user", r!.movementId!, { outcome: "received", pieces: 1 })).rejects.toThrow(/Record the customs step first/);
    await expect(containerService.recordCustomsUnload(box.id, c, user, { how: "officer", sealArrived: "MSC999999" })).rejects.toThrow(/not the one on the papers/);
    const recorded = await containerService.recordCustomsUnload(box.id, c, user, { how: "officer", sealArrived: "MSC999999", t1Mrn: MRN, note: "Officer checked it, new seal from Hamburg" });
    expect(recorded.customs).toMatchObject({ t1Mrn: MRN, sealArrived: "MSC999999", sealDiffers: true, unload: { how: "officer", label: "A customs officer let us unload", note: "Officer checked it, new seal from Hamburg" } });
    // The papers seal is always named in the line now, the same or not (Test Council S5-03).
    expect(recorded.events.at(-1)).toMatchObject({ kind: "customsUnload", label: expect.stringMatching(/seal as arrived MSC999999 \(papers: MSC123456, differs\) · T1 26CZ/) });
    // S5-03: once gated in, the seal on the papers is a manager's to change, with a reason - and a change after the
    // step never turns the red "Seal differs" green: it is judged by the papers seal as it stood at the step.
    await expect(records.updateContainer(box.id, c, { seal: "MSC999999" }, user, "user")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(records.updateContainer(box.id, c, { seal: "MSC999999" }, user, "manager")).rejects.toThrow(/Say why the seal on the papers is changed/);
    const { container: retyped } = await records.updateContainer(box.id, c, { seal: "MSC999999", sealChangeReason: "B/L corrected by the carrier" }, user, "manager");
    expect(retyped.seal).toBe("MSC999999");
    expect(retyped.customs).toMatchObject({ sealDiffers: true, sealOnPapers: "MSC123456" });
    expect(retyped.events.at(-1)).toMatchObject({ kind: "papersSealChanged", label: "Seal on the papers changed: MSC999999", detail: "was MSC123456 · reason: B/L corrected by the carrier" });
    // The same seal sent back with a save changes nothing and asks nothing.
    await records.updateContainer(box.id, c, { seal: "MSC999999", note: "dock 3" }, user, "user");
    // Recorded once; a manager clears a wrong one, with a reason, before the stripping.
    await expect(containerService.recordCustomsUnload(box.id, c, user, { how: "cleared", sealArrived: "none" })).rejects.toThrow(/was recorded/);
    await expect(containerService.voidCustomsUnload(box.id, c, user, "user", "wrong box")).rejects.toMatchObject({ code: "permission_denied" });
    await containerService.stamp(box.id, c, user, "user", "strippingStart");
    await expect(containerService.voidCustomsUnload(box.id, c, user, "manager", "wrong box")).rejects.toThrow(/stripping has started/);
  });

  // Review of fix step 4: a plain user changed the papers seal of a gated-in import box with no History line -
  // houses out, the box made "Loading", the seal typed (an export box's is not checked), "Unloading" again, houses back.
  it("keeps the papers seal of a gated-in import box from a plain user, the flip to an export box and back included", async () => {
    const c = randomUUID();
    const [r] = await warehouseImportService.importShipments(c, user, [randomUUID()]);
    const id = r!.movementId!;
    const box = await records.createContainer(c, { number: "MSKU 123 456-5", equipment: "40' HC", direction: "Unloading", seal: "MSC123456" }, user);
    await containerService.addPositions(box.id, c, user, [id]);
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await containerService.removePosition(box.id, c, user, id);
    await expect(records.updateContainer(box.id, c, { direction: "Loading" }, user, "user")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/gated in — its direction no longer changes/) });
    await expect(records.updateContainer(box.id, c, { seal: "MSC999999" }, user, "user")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(records.updateContainer(box.id, c, { direction: "Unloading", seal: "MSC999999" }, user, "user")).rejects.toMatchObject({ code: "permission_denied" });
    await containerService.addPositions(box.id, c, user, [id]);
    const after = await containerService.detail(box.id, c);
    expect(after).toMatchObject({ direction: "Unloading", seal: "MSC123456", positions: [{ movementId: id }] });
    expect(after.events.filter((e) => e.kind === "papersSealChanged")).toEqual([]);
    // A box not gated in may still be turned; turned into an import box, the seal it is given is logged as one.
    const other = await records.createContainer(c, { number: "TGHU 111 111-0", equipment: "20' DC", direction: "Loading", seal: "OLD1" }, user);
    const { container: turned } = await records.updateContainer(other.id, c, { direction: "Unloading", seal: "MSC777777" }, user, "user");
    expect(turned.events.at(-1)).toMatchObject({ kind: "papersSealChanged", label: "Seal on the papers: MSC777777", detail: "was OLD1" });
  });

  it("works out the VGM from the stuffed houses, and holds the export box until it is sent and its houses are cleared", async () => {
    const c = randomUUID();
    const [r] = await warehouseImportService.importShipments(c, user, [randomUUID()]);
    const id = r!.movementId!;
    await gateMovementRepository.update(id, c, { visit: "příjem", handling: "Export", operationType: "LCL consolidation", colli: 4, weightKg: 2000, measureCbm: 6, customsStatus: "Paperwork Verified" });
    await gateMovementService.stamp(id, c, user, "expDraft");
    await reweighService.record(id, c, user, { weighedKg: 2062 });
    await gateMovementService.stamp(id, c, user, "expReceipt");
    const box = await records.createContainer(c, { number: "TGHU 111 111-0", equipment: "20' DC", direction: "Loading" }, user);
    await containerService.addPositions(box.id, c, user, [id]);
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await expect(containerService.sendVgm(box.id, c, user, { tareKg: 2300 })).rejects.toThrow(/Nothing is stuffed/);
    await containerService.setStuffed(box.id, c, user, id, true);
    await expect(containerService.sendVgm(box.id, c, user, {})).rejects.toThrow(/tare/);
    const sent = await containerService.sendVgm(box.id, c, user, { tareKg: 2300, dunnageKg: 80 });
    expect(sent.vgm).toMatchObject({ cargoKg: 2062, dunnageKg: 80, tareKg: 2300, vgmKg: 4442, notReweighed: 0, sent: { kg: 4442 }, sentDiffers: false });
    expect(sent).toMatchObject({ vgmStatus: "Submitted", cargoKg: 2142, vgmKg: 4442 });
    expect(sent.events.at(-1)).toMatchObject({ kind: "vgmSent", label: "VGM sent: 4,442 kg (tare 2,300 + cargo 2,062 + dunnage 80)" });
    await containerService.stamp(box.id, c, user, "user", "close", { seal: "CZ0084412" });
    const closed = await containerService.detail(box.id, c);
    expect(closed.gateOutIssues).toEqual(["WCZ2026000001: no export MRN", "WCZ2026000001: not cleared for export (Paperwork Verified)"].map((x) => x.replace("WCZ2026000001", closed.positions[0]!.positionRef || closed.positions[0]!.gateRef)));
    await expect(containerService.stamp(box.id, c, user, "user", "gateOut")).rejects.toMatchObject({ code: "permission_denied", message: expect.stringMatching(/no export MRN/) });
    await expect(containerService.stamp(box.id, c, user, "manager", "gateOut")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/Give the reason/) });
    // A manager lets it go anyway; the reason and what was missing stay in its history.
    const out = await containerService.stamp(box.id, c, user, "manager", "gateOut", { overrideReason: "Export declaration at the port of loading" });
    expect(out.container.status).toBe("Gone out");
    expect(out.container.events.find((e) => e.kind === "gateOutOverride")).toMatchObject({ label: expect.stringMatching(/^Gate-out with what was missing: .*no export MRN/), detail: "Export declaration at the port of loading" });
  });

  it("lets an export box go without a word once all is there", async () => {
    const c = randomUUID();
    const [r] = await warehouseImportService.importShipments(c, user, [randomUUID()]);
    const id = r!.movementId!;
    await gateMovementRepository.update(id, c, { visit: "příjem", handling: "Export", operationType: "Cargo storage", colli: 1, weightKg: 300, measureCbm: 1, customsStatus: CUSTOMS_CLEARED, departureMrn: MRN });
    await gateMovementService.stamp(id, c, user, "expDraft");
    await gateMovementService.stamp(id, c, user, "expReceipt");
    const box = await records.createContainer(c, { number: "TGHU 222 222-0", equipment: "20' DC", direction: "Loading" }, user);
    await containerService.addPositions(box.id, c, user, [id]);
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await containerService.setStuffed(box.id, c, user, id, true);
    await containerService.stamp(box.id, c, user, "user", "close", { seal: "S1" });
    await expect(containerService.stamp(box.id, c, user, "user", "gateOut")).rejects.toThrow(/The VGM is not sent/);
    const sent = await containerService.sendVgm(box.id, c, user, { tareKg: 2300 });
    // Not re-weighed: counted at the gate record's weight, and said so.
    expect(sent.vgm).toMatchObject({ notReweighed: 1, vgmKg: 2600 });
    expect(sent.gateOutIssues).toEqual([]);
    expect((await containerService.stamp(box.id, c, user, "user", "gateOut")).container.status).toBe("Gone out");
  });

  it("makes a container from a master job line, offers its houses, and sends the seal back at the close", async () => {
    const c = randomUUID();
    const [s1, s2] = [randomUUID(), randomUUID()];
    const imported = await warehouseImportService.importShipments(c, user, [s1, s2]);
    const mj = { id: randomUUID(), mczNumber: "MCZCONSOL00000030", tradeDirection: "Export", freightMode: "Sea Freight", bookingNumber: "BKG-77", masterBolNumber: "MEDU1234567", vessel: "MSC ANNA", voyage: "123E", pod: "Shanghai (CNSHA)", shippingLine: "MSC", containers: [{ containerNumber: "MSCU6119027", sealNumber: "", type: "40' HC", shipmentIds: [s1] }] };
    boxes.list = [mj];
    await expect(records.masterJobBox(c, "MCZ404")).rejects.toMatchObject({ code: "not_found" });
    expect(await records.masterJobBox(c, "MCZCONSOL00000030")).toMatchObject({ mczNumber: "MCZCONSOL00000030", containers: [{ containerNumber: "MSCU6119027", houses: 1, inWarehouse: null }] });
    await expect(records.createFromMasterJob(c, user, "MCZCONSOL00000030", "TGHU1111110")).rejects.toMatchObject({ code: "not_found" });
    const box = await records.createFromMasterJob(c, user, "MCZCONSOL00000030", "MSCU 611 902-7");
    expect(box).toMatchObject({ number: "MSCU6119027", equipment: "40' HC", direction: "Loading", bookingNumber: "BKG-77", mblNumber: "MEDU1234567", vessel: "MSC ANNA", voyage: "123E", masterJob: "MCZCONSOL00000030", dischargePort: "Shanghai (CNSHA)", carrier: "MSC" });
    // With the Master Job's other lines' houses (S5-07: none here) and its vessel and booking as they are now (S5-10).
    expect(box.fromMasterJob).toEqual({ id: mj.id, mczNumber: "MCZCONSOL00000030", line: { shipmentIds: [s1], sealNumber: "", otherType: "" }, cancelledShipmentIds: [], otherLineShipmentIds: [], now: { vessel: "MSC ANNA", voyage: "123E", bookingNumber: "BKG-77", masterBolNumber: "MEDU1234567", pod: "Shanghai (CNSHA)", shippingLine: "MSC", tradeDirection: "Export" } });
    expect(box.events[0]).toMatchObject({ kind: "fromMasterJob", label: "Made from master job MCZCONSOL00000030, container MSCU6119027 (1 house on it)" });
    // One box, one container: the same line again is refused while this one is in.
    expect((await records.masterJobBox(c, "MCZCONSOL00000030")).containers[0]!.inWarehouse).toBe(box.id);
    await expect(records.createFromMasterJob(c, user, "MCZCONSOL00000030", "MSCU6119027")).rejects.toThrow(/in the warehouse already/);

    // The house on the line is stuffed; the close sends the seal back onto the line.
    const id = imported.find((r) => r.shipmentId === s1)?.movementId ?? imported[0]!.movementId!;
    await gateMovementRepository.update(id, c, { visit: "příjem", handling: "Export", operationType: "Cargo storage", colli: 1, weightKg: 100, measureCbm: 1 });
    await gateMovementService.stamp(id, c, user, "expDraft");
    await gateMovementService.stamp(id, c, user, "expReceipt");
    await containerService.addPositions(box.id, c, user, [id]);
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await containerService.setStuffed(box.id, c, user, id, true);
    boxes.sealBack.mockRejectedValueOnce(new Error("shipments down"));
    const closed = await containerService.stamp(box.id, c, user, "user", "close", { seal: "CZ0084412" });
    expect(closed.notice).toMatch(/The seal was not sent to the master job/);
    expect(closed.container.masterSealSent).toBe("");
    expect(closed.container.events.at(-1)).toMatchObject({ kind: "sealNotSentBack" });
    // Review of fix step 4: every refusal but one was worded "could not be reached — send it again". Only then is it
    // unavailable; Shipments refusing it is a precondition, saying what to do instead.
    expect(closed.notice).toBe("The seal was not sent to the master job: the master job could not be reached — send it again from the container page.");
    boxes.sealBack.mockRejectedValueOnce(APIError.notFound("Master job not found"));
    await expect(containerService.sendSealBack(box.id, c, user)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "The seal was not sent to the master job: the master job is not found (it may have been deleted) — record the seal on the houses' shipments by hand.",
    });
    boxes.sealBack.mockRejectedValueOnce(APIError.failedPrecondition("Master job MCZCONSOL00000030 has no container MSCU6119027 — add it there, then send the seal again"));
    await expect(containerService.sendSealBack(box.id, c, user)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/: Master job MCZCONSOL00000030 has no container MSCU6119027 — add it there, then send the seal again\.$/) });
    boxes.sealBack.mockRejectedValueOnce(new Error("shipments down"));
    await expect(containerService.sendSealBack(box.id, c, user)).rejects.toMatchObject({ code: "unavailable" });
    boxes.sealBack.mockResolvedValueOnce({ mczNumber: "MCZCONSOL00000030", previous: "", onShipments: [] });
    const again = await containerService.sendSealBack(box.id, c, user);
    expect(boxes.sealBack).toHaveBeenLastCalledWith({ masterJobId: mj.id, containerNumber: "MSCU6119027", seal: "CZ0084412" });
    expect(again.container.masterSealSent).toBe("CZ0084412");
    expect(again.container.events.at(-1)).toMatchObject({ kind: "sealSentBack", label: "Seal CZ0084412 sent to master job MCZCONSOL00000030" });
    // (This pinned "sent: nothing is sent twice": changed for MJ30 fault 170 - the line may have been emptied there
    // since, so the button sends the same seal again; Shipments writes nothing when it already holds it.)
    boxes.sealBack.mockResolvedValue({ mczNumber: "MCZCONSOL00000030", previous: "", onShipments: [] });
    await containerService.sendSealBack(box.id, c, user);
    expect(boxes.sealBack).toHaveBeenCalledTimes(6);

    // The seal of the closed box: a manager's change, with a reason, in History and sent again (decision 11).
    await expect(records.updateContainer(box.id, c, { seal: "CZ0099999", sealChangeReason: "typed wrong at the close" }, user, "user")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(records.updateContainer(box.id, c, { seal: "CZ0099999" }, user, "manager")).rejects.toMatchObject({ code: "invalid_argument" });
    const { container: changed, notice } = await records.updateContainer(box.id, c, { seal: "CZ0099999", sealChangeReason: "typed wrong at the close" }, user, "manager");
    expect(changed).toMatchObject({ seal: "CZ0099999", masterSealSent: "CZ0099999" });
    expect(notice).toBe("");
    expect(changed.events.find((e) => e.kind === "closedSealChanged")).toMatchObject({ detail: "was CZ0084412 · reason: typed wrong at the close" });
    expect(boxes.sealBack).toHaveBeenLastCalledWith({ masterJobId: mj.id, containerNumber: "MSCU6119027", seal: "CZ0099999" });
    // Saved, but the master job could not be reached: the save says so, not only the container's history.
    boxes.sealBack.mockRejectedValueOnce(new Error("shipments down"));
    expect(await records.updateContainer(box.id, c, { seal: "CZ0088888", sealChangeReason: "typed wrong again" }, user, "manager")).toMatchObject({
      container: { seal: "CZ0088888", masterSealSent: "CZ0099999" },
      notice: "The seal was not sent to the master job: the master job could not be reached — send it again from the container page.",
    });
    // Its master job is not another one because somebody typed over the text.
    await expect(records.updateContainer(box.id, c, { masterJob: "MCZCONSOL00000099" }, user, "manager")).rejects.toMatchObject({ code: "failed_precondition" });

    // What says which containers were made from a master job (the refusal to delete it).
    expect((await containerService.containersOfMasterJobs(c, [mj.id])).containers).toEqual([{ id: box.id, masterJobId: mj.id, number: "MSCU6119027", gateOutAt: null }]);
    expect((await containerService.containersOfMasterJobs(randomUUID(), [mj.id])).containers).toEqual([]);
    // Where it stands, for the master job's Tracking tab (Council Outlay 17, B3).
    expect(await containerService.boxesStanding(c, mj.id)).toEqual([
      expect.objectContaining({ id: box.id, number: "MSCU6119027", kind: "export", status: "Closed", gateOutAt: null, sealOnPapers: "", sealArrived: "" }),
    ]);
    expect(await containerService.boxesStanding(randomUUID(), mj.id)).toEqual([]);
    expect(await containerService.boxesStanding(c, "not an id")).toEqual([]);

    // The close voided: the seal last sent comes off the master job (fault 230). Not reached, the notice says what to do.
    boxes.sealBack.mockRejectedValueOnce(new Error("shipments down"));
    const voided = await containerService.voidStamp(box.id, c, user, "manager", "close", "closed the wrong box");
    expect(voided.notice).toBe("The seal CZ0099999 was not taken off the master job: the master job could not be reached — clear it on the master job's container line by hand.");
    expect(voided.container).toMatchObject({ closedAt: null, masterSealSent: "CZ0099999" });
    // Closed again with another seal and voided: that one is taken off.
    boxes.sealBack.mockResolvedValueOnce({ mczNumber: "MCZCONSOL00000030", previous: "CZ0099999", onShipments: [] });
    await containerService.stamp(box.id, c, user, "user", "close", { seal: "CZ0077777" });
    boxes.sealBack.mockResolvedValueOnce({ mczNumber: "MCZCONSOL00000030", previous: "CZ0077777", onShipments: [] });
    const off = await containerService.voidStamp(box.id, c, user, "manager", "close", "one more house");
    expect(boxes.sealBack).toHaveBeenLastCalledWith({ masterJobId: mj.id, containerNumber: "MSCU6119027", seal: "CZ0077777", takeOff: true });
    expect(off).toMatchObject({ notice: "Seal CZ0077777 taken off master job MCZCONSOL00000030: the close was voided.", container: { masterSealSent: "" } });
    expect(off.container.events.at(-1)).toMatchObject({ kind: "sealTakenOff", label: "Seal CZ0077777 taken off master job MCZCONSOL00000030" });

    // The master job not answering leaves the container with its own MCZ text and no line.
    boxes.fail = true;
    expect((await containerService.detail(box.id, c)).fromMasterJob).toEqual({ id: mj.id, mczNumber: "MCZCONSOL00000030", line: null, cancelledShipmentIds: [], otherLineShipmentIds: [], now: null });
  });

  it("holds the close while a shipment on the master job's line is not stuffed, and leaves a cancelled one out (MJ30-2633)", async () => {
    const c = randomUUID();
    const [s1, s2, s3] = [randomUUID(), randomUUID(), randomUUID()];
    const imported = await warehouseImportService.importShipments(c, user, [s1]);
    const line = { containerNumber: "MSCU6119027", sealNumber: "", type: "40' HC", shipmentIds: [s1, s2, s3] };
    const mj = { id: randomUUID(), mczNumber: "MCZCONSOL00000034", tradeDirection: "Domestic", freightMode: "Sea Freight", bookingNumber: "", masterBolNumber: "", vessel: "", voyage: "", pod: "", shippingLine: "", containers: [line], houses: [{ shipmentId: s2, jobNumber: "CZLCL00000014", cancelled: false }, { shipmentId: s3, jobNumber: "CZLCL00000015", cancelled: true }] };
    boxes.list = [mj];
    boxes.sealBack.mockResolvedValue({ mczNumber: mj.mczNumber, previous: "" });
    // The number in small letters is the same one; the cancelled shipment is not counted.
    expect((await records.masterJobBox(c, "mczconsol00000034")).containers[0]).toMatchObject({ houses: 2, cancelled: 1 });
    // Neither Import nor Export: the person says which.
    await expect(records.createFromMasterJob(c, user, mj.mczNumber, "MSCU6119027")).rejects.toThrow(/is Domestic — say whether/);
    const box = await records.createFromMasterJob(c, user, mj.mczNumber, "MSCU6119027", "Loading");
    const id = imported.find((r) => r.shipmentId === s1)!.movementId!;
    await gateMovementRepository.update(id, c, { visit: "příjem", handling: "Export", operationType: "Cargo storage", colli: 1, weightKg: 100, measureCbm: 1 });
    await gateMovementService.stamp(id, c, user, "expDraft");
    await gateMovementService.stamp(id, c, user, "expReceipt");
    await containerService.addPositions(box.id, c, user, [id]);
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await containerService.setStuffed(box.id, c, user, id, true);
    await expect(containerService.sendSealBack(box.id, c, user)).rejects.toThrow(/not closed yet/);
    const [issue] = (await containerService.detail(box.id, c)).closeIssues;
    expect(issue).toMatch(/also has CZLCL00000014 \(no position in the warehouse\), not stuffed here/);
    await expect(containerService.stamp(box.id, c, user, "user", "close", { seal: "S1" })).rejects.toMatchObject({ code: "permission_denied" });
    // Review of system-30: Co-Loading not answering let the close go without this check, which needs the master job alone.
    const { shipments } = await import("~encore/clients");
    let sailingsAsked = 0;
    vi.mocked(shipments._internalCoLoadingSailingsOf).mockImplementationOnce(async () => {
      sailingsAsked++;
      throw new Error("co-loading down");
    });
    await expect(containerService.stamp(box.id, c, user, "user", "close", { seal: "S1" })).rejects.toMatchObject({ code: "permission_denied" });
    expect(sailingsAsked).toBe(1);
    const closed = await containerService.stamp(box.id, c, user, "manager", "close", { seal: "S1", overrideReason: "it follows by the next box", issuesSeen: [issue!] });
    expect(closed.container.closeIssues).toEqual([]);
    // The line gone from the master job: the house in the box is on no line of it (fault 171).
    mj.containers = [];
    expect((await containerService.detail(box.id, c)).sailingIssues).toEqual([expect.stringMatching(/not on this container's line of master job MCZCONSOL00000034/)]);
  });

  it("refuses the seal on the papers typed over the master job's, and names a house taken off the line (MJ30 faults 172, 173)", async () => {
    const c = randomUUID();
    const s1 = randomUUID();
    const imported = await warehouseImportService.importShipments(c, user, [s1]);
    const id = imported[0]!.movementId!;
    await gateMovementRepository.update(id, c, { visit: "výdej", handling: "Import", colli: 4, weightKg: 400, measureCbm: 2 });
    const mj = { id: randomUUID(), mczNumber: "MCZCONSOL00000035", tradeDirection: "Import", freightMode: "Sea Freight", bookingNumber: "", masterBolNumber: "", vessel: "", voyage: "", pod: "", shippingLine: "", containers: [{ containerNumber: "MSCU6119027", sealNumber: "MSC123456", type: "40' HC", shipmentIds: [s1] }] };
    boxes.list = [mj];
    const box = await records.createFromMasterJob(c, user, mj.mczNumber, "MSCU6119027");
    await expect(records.updateContainer(box.id, c, { seal: "MSC999999" }, user, "user")).rejects.toThrow(/comes from master job MCZCONSOL00000035: correct it there/);
    await expect(containerService.sendSealBack(box.id, c, user)).rejects.toThrow(/import container/);
    expect((await containerService.addPositions(box.id, c, user, [id])).sailingIssues).toEqual([]);
    mj.containers[0]!.shipmentIds = [];
    expect((await containerService.detail(box.id, c)).sailingIssues).toEqual([expect.stringMatching(/in this container, but not on its line of master job MCZCONSOL00000035/)]);
    // The line names no seal: the box has its own, as before.
    mj.containers[0]!.sealNumber = "";
    expect(await records.updateContainer(box.id, c, { seal: "MSC999999" }, user, "user")).toMatchObject({ container: { seal: "MSC999999" }, notice: "" });
  });

  it("keeps no container of a master job deleted while it was being made", async () => {
    const c = randomUUID();
    const mj = { id: randomUUID(), mczNumber: "MCZCONSOL00000039", tradeDirection: "Export", freightMode: "Sea Freight", bookingNumber: "", masterBolNumber: "", vessel: "", voyage: "", pod: "", shippingLine: "", containers: [{ containerNumber: "MSCU6119027", sealNumber: "", type: "40' HC", shipmentIds: [] as string[] }] };
    boxes.list = [mj];
    const { shipments } = await import("~encore/clients");
    vi.mocked(shipments._internalMasterJobBoxes).mockImplementationOnce(async () => {
      // Read once more as it is, then deleted.
      boxes.list = [];
      return { masterJobs: [mj] } as never;
    });
    await expect(records.createFromMasterJob(c, user, mj.mczNumber, "MSCU6119027")).rejects.toMatchObject({ code: "failed_precondition", message: "Master job MCZCONSOL00000039 was deleted meanwhile, so the container was not made" });
    expect(await records.listContainers(c)).toEqual([]);
  });

  it("reads the papers seal of an import box live from its master job's line at the customs step (Test Council S5-03)", async () => {
    const c = randomUUID();
    const mj = { id: randomUUID(), mczNumber: "MCZCONSOL00000031", tradeDirection: "Import", freightMode: "Sea Freight", bookingNumber: "", masterBolNumber: "MEDU7654321", vessel: "MSC ANNA", voyage: "123E", pod: "", shippingLine: "MSC", containers: [{ containerNumber: "MSCU6119027", sealNumber: "MSC123456", type: "40' HC", shipmentIds: [] as string[] }] };
    boxes.list = [mj];
    const box = await records.createFromMasterJob(c, user, "MCZCONSOL00000031", "MSCU6119027");
    expect(box).toMatchObject({ direction: "Unloading", seal: "MSC123456" });
    // The desk corrects the seal on the Master Job after the box was made: the step compares against the new one.
    mj.containers[0]!.sealNumber = "MSC777777";
    await expect(containerService.recordCustomsUnload(box.id, c, user, { how: "officer", sealArrived: "MSC123456" })).rejects.toThrow(/^The seal on the door \(MSC123456\) is not the one on the papers — say what customs said about it$/);
    const recorded = await containerService.recordCustomsUnload(box.id, c, user, { how: "officer", sealArrived: "MSC777777" });
    expect(recorded).toMatchObject({ seal: "MSC777777", customs: { sealDiffers: false, sealOnPapers: "MSC777777" } });
    expect(recorded.events.slice(-2).map((e) => e.kind)).toEqual(["papersSealChanged", "customsUnload"]);
    // Until the stripping starts a wrong one is corrected on the master job; from then on by a manager here, with a reason.
    const change = { seal: "MSC888888", sealChangeReason: "Typing mistake on the papers" };
    await expect(records.updateContainer(box.id, c, change, user, "manager")).rejects.toThrow(/comes from master job/);
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await containerService.stamp(box.id, c, user, "user", "strippingStart");
    await expect(records.updateContainer(box.id, c, change, user, "user")).rejects.toMatchObject({ code: "permission_denied" });
    expect(await records.updateContainer(box.id, c, change, user, "manager")).toMatchObject({ container: { seal: "MSC888888" } });
  });

  // Review of fix step 4: the read behind the desk's Master Job card had no test, and said "VGM sent" when the box
  // weighed another figure since.
  it("answers the desk the export boxes of a master job, with the VGM as sent and whether the box weighs another figure now", async () => {
    const c = randomUUID();
    const s1 = randomUUID();
    const [r] = await warehouseImportService.importShipments(c, user, [s1]);
    const id = r!.movementId!;
    const mj = { id: randomUUID(), mczNumber: "MCZCONSOL00000032", tradeDirection: "Export", freightMode: "Sea Freight", bookingNumber: "BKG-78", masterBolNumber: "MEDU1234568", vessel: "MSC ANNA", voyage: "123E", pod: "", shippingLine: "MSC", containers: [{ containerNumber: "MSCU6119027", sealNumber: "", type: "40' HC", shipmentIds: [s1] }] };
    boxes.list = [mj];
    const box = await records.createFromMasterJob(c, user, "MCZCONSOL00000032", "MSCU6119027");
    expect(await containerService.masterJobBoxes(c, [mj.id, "not-an-id"])).toEqual({ boxes: [{ masterJobId: mj.id, number: "MSCU6119027", vgmSent: null, sentDiffers: false, gateOutAt: null }] });
    await gateMovementRepository.update(id, c, { visit: "příjem", handling: "Export", operationType: "Cargo storage", colli: 1, weightKg: 300, measureCbm: 1 });
    await gateMovementService.stamp(id, c, user, "expDraft");
    await gateMovementService.stamp(id, c, user, "expReceipt");
    await containerService.addPositions(box.id, c, user, [id]);
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await containerService.setStuffed(box.id, c, user, id, true);
    await containerService.sendVgm(box.id, c, user, { tareKg: 2300 });
    expect((await containerService.masterJobBoxes(c, [mj.id])).boxes).toEqual([{ masterJobId: mj.id, number: "MSCU6119027", vgmSent: { kg: 2600, by: expect.any(String), at: expect.any(String) }, sentDiffers: false, gateOutAt: null }]);
    // The tare corrected since: the box weighs another figure, and the desk is told.
    await records.updateContainer(box.id, c, { tareKg: 2400 }, user);
    expect((await containerService.masterJobBoxes(c, [mj.id])).boxes[0]).toMatchObject({ vgmSent: { kg: 2600 }, sentDiffers: true });
    // Another company has no box of it.
    expect(await containerService.masterJobBoxes(randomUUID(), [mj.id])).toEqual({ boxes: [] });
  });

  // Review of fix step 4: every load of the Containers tab read each Master Job ever used, gone-out boxes included.
  it("reads the Master Job of a gone-out box on its own page only, not for the containers list", async () => {
    const c = randomUUID();
    const mj = { id: randomUUID(), mczNumber: "MCZCONSOL00000033", tradeDirection: "Import", freightMode: "Sea Freight", bookingNumber: "", masterBolNumber: "MEDU7654322", vessel: "MSC ANNA", voyage: "123E", pod: "", shippingLine: "MSC", containers: [{ containerNumber: "MSCU6119027", sealNumber: "", type: "40' HC", shipmentIds: [] as string[] }] };
    boxes.list = [mj];
    const box = await records.createFromMasterJob(c, user, "MCZCONSOL00000033", "MSCU6119027");
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    await containerService.recordCustomsUnload(box.id, c, user, { how: "cleared", sealArrived: "none" });
    await containerService.stamp(box.id, c, user, "user", "strippingStart");
    await containerService.stamp(box.id, c, user, "user", "gateOut");
    const { shipments } = await import("~encore/clients");
    const read = vi.mocked(shipments._internalMasterJobBoxes);
    read.mockClear();
    const [listed] = await records.listContainers(c);
    expect(read).not.toHaveBeenCalled();
    expect(listed!.fromMasterJob).toMatchObject({ id: mj.id, mczNumber: "MCZCONSOL00000033", line: null, now: null });
    const page = await containerService.detail(box.id, c);
    expect(read).toHaveBeenCalledWith({ ids: [mj.id] });
    expect(page.fromMasterJob).toMatchObject({ line: { shipmentIds: [], sealNumber: "" }, now: { vessel: "MSC ANNA" } });
  });

  it("holds the close and the gate-out for a stuffed house rolled to another sailing, and tells the houses of a manager's gate-out (Test Council S5-05, S5-14)", async () => {
    const c = randomUUID();
    const [s1, s2] = [randomUUID(), randomUUID()];
    const imported = await warehouseImportService.importShipments(c, user, [s1, s2]);
    const ids = [s1, s2].map((s) => imported.find((r) => r.shipmentId === s)!.movementId!);
    for (const id of ids) {
      await gateMovementRepository.update(id, c, { visit: "příjem", handling: "Export", operationType: "Cargo storage", colli: 1, weightKg: 100, measureCbm: 1, customsStatus: CUSTOMS_CLEARED, departureMrn: MRN });
      await gateMovementService.stamp(id, c, user, "expDraft");
      await gateMovementService.stamp(id, c, user, "expReceipt");
    }
    const box = await records.createContainer(c, { number: "TGHU 333 333-0", equipment: "20' DC", direction: "Loading" }, user);
    await containerService.addPositions(box.id, c, user, ids);
    await containerService.stamp(box.id, c, user, "user", "gateIn");
    for (const id of ids) await containerService.setStuffed(box.id, c, user, id, true);
    // Both on WEEK 51, then the second is rolled to WEEK 52 in Co-Loading.
    const { shipments } = await import("~encore/clients");
    const week = (shipmentId: string, n: number) => ({ shipmentId, sailingId: `00000000-0000-4000-8000-0000000000${n}`, serviceId: "svc", vessel: `WEEK ${n}`, voyage: "" });
    vi.mocked(shipments._internalCoLoadingSailingsOf).mockResolvedValue({ sailings: [week(s1, 51), week(s2, 52)] } as never);
    // One each: no sailing has most of the houses - the box is stopped as a whole.
    await expect(containerService.stamp(box.id, c, user, "user", "close", { seal: "S1" })).rejects.toMatchObject({ code: "permission_denied", message: expect.stringMatching(/cannot be closed yet — The houses are booked on different sailings/) });
    const closed = await containerService.stamp(box.id, c, user, "manager", "close", { seal: "S1", overrideReason: "both sail in this box, agreed with the desk" });
    expect(closed.container.events.find((e) => e.kind === "closeOverride")).toMatchObject({ detail: "both sail in this box, agreed with the desk" });
    expect(closed.container.sailingIssues).toHaveLength(1);
    await containerService.sendVgm(box.id, c, user, { tareKg: 2300 });
    await expect(containerService.stamp(box.id, c, user, "user", "gateOut")).rejects.toMatchObject({ code: "permission_denied", message: expect.stringMatching(/different sailings/) });
    await containerService.stamp(box.id, c, user, "manager", "gateOut", { overrideReason: "both sail in this box, agreed with the desk" });
    // S5-14: each house's record carries the override, with what concerns it.
    for (const id of ids) {
      const m = await gateMovementService.get(id, c);
      expect(m.events.find((e) => e.kind === "gateOutOverride")).toMatchObject({ label: expect.stringMatching(/^Left in container TGHU 333 333-0 on a manager's word, with what was missing: The houses are booked on different sailings/), detail: "both sail in this box, agreed with the desk" });
    }
    vi.mocked(shipments._internalCoLoadingSailingsOf).mockResolvedValue({ sailings: [] } as never);
  });
});
