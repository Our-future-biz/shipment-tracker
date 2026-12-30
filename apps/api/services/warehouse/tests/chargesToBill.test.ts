import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acceptedPrice, CHARGE_ACCEPTED_EVENT, chargeRef, chargesToBill, linesTogether, withAccepted, type ChargeSource } from "../services/chargesToBill";

// Owl Council 2, F5: no chargeable warehouse work reached an invoice line. The warehouse proposes a
// job's charges; Operations accept them onto the job's Selling.

const lines = vi.hoisted(() => ({ list: [] as { ref: string; sellingId: string; description: string; qty: number; unitPrice: number; amount: number; currency: string; invoice: boolean; invoiced: boolean; addedAt: string }[], accept: vi.fn() }));
vi.mock("~encore/clients", async () => ({
  shipments: { shipmentUpdate: vi.fn(async () => ({})), shipmentGet: vi.fn((await import("./shipmentFakes")).getShipment) },
  invoicing: {
    ...(await import("./shipmentFakes")).invoicingFake,
    _internalWarehouseChargeList: vi.fn(async () => ({ lines: lines.list, others: [] as { sellingId: string; category: string; description: string; amount: number; currency: string }[] })),
    _internalWarehouseChargeAccept: lines.accept,
  },
  auth: (await import("./authFake")).authFake([]),
}));

import { chargesToBillService } from "../services/chargesToBill.service";
import { warehouseImportService } from "../services/warehouseImport.service";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { gateMovementService } from "../services/gateMovement.service";
import { addDays, pragueDate } from "../services/storage";
import { reopenChargeableStorage } from "../services/storageSettled.service";

/** 10:00 UTC of today's Prague day: 11:00 or 12:00 in Prague, far from either midnight. */
const PINNED = new Date(`${pragueDate(new Date())}T10:00:00.000Z`);
const ID = "27e6061e-7274-4e4b-9807-f0d254018d38";
const event = (kind: string) => ({ kind, label: kind, at: "2026-11-20T09:00:00.000Z", by: "Eva" });
const source = (over: Partial<ChargeSource> = {}): ChargeSource => ({
  id: ID,
  ref: "WCZ2026000045",
  storage: { started: true, stopped: false, startDate: "2026-11-10", stopDate: "", freeDays: 7, chargeableDays: 0, wm: 4, dailyCzk: 120, estimatedCzk: 0 },
  events: [],
  ...over,
});
const chargeable = (over = {}) => ({ ...source().storage, chargeableDays: 5, wm: 10, dailyCzk: 220, estimatedCzk: 1100, ...over });

describe("what a gate record proposes to bill", () => {
  it("is nothing for cargo within its free time that nothing was done to", () => {
    expect(chargesToBill(source())).toEqual([]);
  });

  it("is the storage, priced by the storage clock", () => {
    const [storage] = chargesToBill(source({ storage: chargeable() }));
    expect(storage).toEqual({
      key: "storage",
      ref: `warehouse:${ID}:storage`,
      label: "Storage",
      category: "cfs_storage",
      description: "Warehouse storage WCZ2026000045: 5 days after 7 free",
      qty: 5,
      unit: "day",
      unitPriceCzk: 220,
      amountCzk: 1100,
      basis: "In the warehouse from 2026-11-10 (still in the warehouse); 10 W/M × CZK 22 a day, at least CZK 120 a day",
      running: true,
    });
    // Once the cargo has left the days are final.
    expect(chargesToBill(source({ storage: chargeable({ stopped: true, stopDate: "2026-11-21", chargeableDays: 1 }) }))[0]).toMatchObject({ qty: 1, description: expect.stringMatching(/: 1 day after/), running: false, basis: expect.stringMatching(/\(2026-11-21\)/) });
  });

  it("is the work that was done, for the one accepting to price", () => {
    const got = chargesToBill(source({ events: [event("tallyReceived"), event("reweighed"), event("reweighed"), event("labelPrinted"), event("surveySaved"), event("surveySaved"), event("leftInContainer")] }));
    expect(got.map((c) => [c.key, c.qty, c.unit, c.unitPriceCzk, c.category])).toEqual([
      ["stripping", 1, "position", null, "cfs_destination"],
      ["stuffing", 1, "position", null, "cfs_origin"],
      ["reweigh", 2, "weighing", null, "handling"],
      ["labels", 1, "print", null, "handling"],
      ["survey", 1, "survey", null, "handling"],
    ]);
    expect(got.find((c) => c.key === "reweigh")).toMatchObject({ description: "Re-weighing WCZ2026000045", basis: "Re-weighed 2 times", amountCzk: null });
  });

  it("leaves out work that was taken back", () => {
    expect(chargesToBill(source({ events: [event("tallyReceived"), event("tallyVoided"), event("leftInContainer"), event("leftInContainerVoided")] }))).toEqual([]);
  });

  it("is accepted at its tariff, or at the price given when the app has none", () => {
    const [storage] = chargesToBill(source({ storage: chargeable() }));
    const [reweigh] = chargesToBill(source({ events: [event("reweighed")] }));
    expect(acceptedPrice(storage!, undefined)).toEqual({ unitPriceCzk: 220 });
    expect(acceptedPrice(storage!, 200)).toEqual({ unitPriceCzk: 200 });
    expect(acceptedPrice(reweigh!, undefined)).toEqual({ refused: expect.stringMatching(/give the price per weighing/) });
    expect(acceptedPrice(reweigh!, 150.456)).toEqual({ unitPriceCzk: 150.46 });
    expect(acceptedPrice(reweigh!, -1)).toEqual({ refused: expect.stringMatching(/0 or more/) });
  });

  it("says when an accepted line no longer agrees with the tariff", () => {
    const [storage] = chargesToBill(source({ storage: chargeable() }));
    const line = (amount: number, currency = "CZK") => ({ sellingId: "s1", qty: 3, unitPrice: 220, amount, currency, addedAt: "2026-11-20T09:00:00.000Z" });
    expect(withAccepted(storage!, undefined)).toMatchObject({ accepted: null, differsByCzk: null });
    expect(withAccepted(storage!, line(1100))).toMatchObject({ accepted: { amount: 1100 }, differsByCzk: null });
    // Accepted at three days, five by now.
    expect(withAccepted(storage!, line(660))).toMatchObject({ differsByCzk: 440 });
    expect(withAccepted(storage!, line(660, "EUR"))).toMatchObject({ differsByCzk: null });
    expect(chargeRef(ID.toUpperCase(), "storage")).toBe(`warehouse:${ID}:storage`);
  });

  it("offers the days storage grew by since its line was invoiced, and counts them once they have a line (fault 95)", () => {
    const [storage] = chargesToBill(source({ storage: chargeable({ chargeableDays: 8 }) }));
    const line = (qty: number, invoiced: boolean) => ({ sellingId: "s1", qty, unitPrice: 220, amount: qty * 220, currency: "CZK", addedAt: "2026-12-01T09:00:00.000Z", invoiced });
    // Not invoiced: the line itself is changed on Costs Breakdown.
    expect(withAccepted(storage!, line(7, false))).toMatchObject({ differsByCzk: 220, moreDaysToAdd: null, accepted: { invoiced: false } });
    expect(withAccepted(storage!, line(7, true))).toMatchObject({ differsByCzk: 220, moreDaysToAdd: 1, accepted: { invoiced: true } });
    expect(withAccepted(storage!, linesTogether([line(7, true), line(1, false)]))).toMatchObject({ differsByCzk: null, moreDaysToAdd: null, accepted: { sellingId: "s1", qty: 8, amount: 1760, invoiced: false } });
    expect(linesTogether([])).toBeUndefined();
  });
});

describe("charges to bill of a job (database)", () => {
  const user = randomUUID();
  // The service counts the storage days by its own clock, and the received day below is set from the test's: pinned
  // to the middle of today's Prague day, the two never fall on two sides of a midnight (review of fix step 4: 6 days, not 5).
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    vi.setSystemTime(PINNED);
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  beforeEach(() => {
    lines.list = [];
    lines.accept.mockReset();
    lines.accept.mockImplementation(async (req: { ref: string; description: string; qty: number; unitPrice: number; currency: string }) => {
      const line = { ref: req.ref, sellingId: randomUUID(), description: req.description, qty: req.qty, unitPrice: req.unitPrice, amount: req.qty * req.unitPrice, currency: req.currency, invoice: true, invoiced: false, addedAt: new Date().toISOString() };
      lines.list.push(line);
      return { line, created: true };
    });
  });

  // An outbound position of a shipment, received 12 days ago: 5 days over its 7 free.
  async function stored() {
    const c = randomUUID();
    const shipmentId = randomUUID();
    const [r] = await warehouseImportService.importShipments(c, user, [shipmentId]);
    const id = r!.movementId!;
    await gateMovementRepository.update(id, c, { loadInDate: addDays(pragueDate(new Date()), -11), measureCbm: 10, weightKg: 1000, status: "In Warehouse" });
    return { c, shipmentId, id };
  }

  it("lists the storage, and an accepted charge becomes one selling line, logged on the gate record", async () => {
    const { c, shipmentId, id } = await stored();
    const before = await chargesToBillService.forShipment(c, shipmentId);
    expect(before.invoicingRead).toBe(true);
    expect(before.positions).toHaveLength(1);
    expect(before.positions[0]!.charges).toMatchObject([{ key: "storage", qty: 5, unitPriceCzk: 220, amountCzk: 1100, accepted: null, running: true }]);

    const after = await chargesToBillService.accept(c, user, shipmentId, id, "storage");
    expect(lines.accept).toHaveBeenCalledWith({ shipmentId, ref: `warehouse:${id}:storage`, category: "cfs_storage", description: expect.stringMatching(/^Warehouse storage .*: 5 days after 7 free$/), qty: 5, unitPrice: 220, currency: "CZK" });
    expect(after).toMatchObject({ created: true, positions: [{ movementId: id, charges: [{ key: "storage", accepted: { amount: 1100, currency: "CZK" }, differsByCzk: null }] }] });
    expect((await gateMovementService.get(id, c)).events.at(-1)).toMatchObject({ kind: CHARGE_ACCEPTED_EVENT, label: "Charge to bill accepted: Storage — CZK 1,100 on the job's Selling" });
  });

  it("adds the days since an invoice on a line of their own, once (fault 95)", async () => {
    const { c, shipmentId, id } = await stored();
    await chargesToBillService.accept(c, user, shipmentId, id, "storage");
    await gateMovementRepository.update(id, c, { loadInDate: addDays(pragueDate(new Date()), -13) });
    // Its line is not on an invoice yet: it is changed, nothing is added beside it.
    await expect(chargesToBillService.accept(c, user, shipmentId, id, "storage", undefined, { moreDays: true })).resolves.toMatchObject({ created: false });
    expect(lines.accept).toHaveBeenCalledTimes(1);
    lines.list[0]!.invoiced = true;
    const after = await chargesToBillService.accept(c, user, shipmentId, id, "storage", undefined, { moreDays: true });
    expect(lines.accept).toHaveBeenLastCalledWith(expect.objectContaining({ ref: `warehouse:${id}:storage`, qty: 2, unitPrice: 220, beyondQty: 5, description: expect.stringMatching(/the 2 days not invoiced yet$/) }));
    expect(after).toMatchObject({ created: true, positions: [{ charges: [{ accepted: { qty: 7, amount: 1540 }, moreDaysToAdd: null, differsByCzk: null }] }] });
  });

  it("refuses a charge of another shipment, one that is not there, and work without a price", async () => {
    const { c, shipmentId, id } = await stored();
    await expect(chargesToBillService.accept(c, user, randomUUID(), id, "storage")).rejects.toMatchObject({ code: "not_found" });
    await expect(chargesToBillService.accept(c, user, shipmentId, id, "demurrage")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(chargesToBillService.accept(c, user, shipmentId, id, "survey")).rejects.toMatchObject({ code: "failed_precondition" });
    await gateMovementRepository.appendEvents(id, c, [{ kind: "surveySaved", label: "Survey saved", at: new Date().toISOString(), by: "Eva" }]);
    await expect(chargesToBillService.accept(c, user, shipmentId, id, "survey")).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringMatching(/give the price per survey/) });
    await chargesToBillService.accept(c, user, shipmentId, id, "survey", 350);
    expect(lines.accept).toHaveBeenLastCalledWith(expect.objectContaining({ ref: `warehouse:${id}:survey`, qty: 1, unitPrice: 350 }));
    expect(lines.accept).toHaveBeenCalledTimes(1);
  });

  // Test Council S4-05: the job's Selling already held the charge another way, and the card could only add it.
  it("shows what the job's Selling holds of the same charge code, and a proposal can be set aside and proposed again", async () => {
    const { c, shipmentId, id } = await stored();
    const { invoicing } = await import("~encore/clients");
    const others = [{ sellingId: randomUUID(), category: "cfs_storage", description: "Storage Oct (live warehouse)", amount: 900, currency: "CZK" }];
    vi.mocked(invoicing._internalWarehouseChargeList).mockImplementation(async () => ({ lines: lines.list, others }));
    try {
      const before = await chargesToBillService.forShipment(c, shipmentId);
      expect(before).toMatchObject({ positions: [{ charges: [{ key: "storage", sameCode: [{ description: "Storage Oct (live warehouse)", amount: 900 }], dismissed: null }] }] });

      await expect(chargesToBillService.dismiss(c, user, shipmentId, id, "storage", { how: "billed", reason: "x" })).rejects.toMatchObject({ code: "invalid_argument" });
      await expect(chargesToBillService.dismiss(c, user, randomUUID(), id, "storage", { how: "billed", reason: "typed by hand" })).rejects.toMatchObject({ code: "not_found" });
      const set = await chargesToBillService.dismiss(c, user, shipmentId, id, "storage", { how: "billed", reason: "typed by hand for the live period" });
      expect(set.positions[0]!.charges[0]).toMatchObject({ key: "storage", accepted: null, dismissed: { how: "billed", reason: "typed by hand for the live period" } });
      expect((await gateMovementService.get(id, c)).events.at(-1)).toMatchObject({ kind: "chargeDismissed", label: "Charge to bill set aside: Storage — already billed", detail: "typed by hand for the live period" });
      expect(lines.accept).not.toHaveBeenCalled();

      const again = await chargesToBillService.dismiss(c, user, shipmentId, id, "storage", { again: true });
      expect(again.positions[0]!.charges[0]).toMatchObject({ key: "storage", dismissed: null });
      // Asked twice: nothing more is written.
      const events = (await gateMovementService.get(id, c)).events.length;
      await chargesToBillService.dismiss(c, user, shipmentId, id, "storage", { again: true });
      expect((await gateMovementService.get(id, c)).events).toHaveLength(events);

      // A charge that is on the job's Selling is not set aside: its line is changed or deleted there.
      await chargesToBillService.accept(c, user, shipmentId, id, "storage");
      await expect(chargesToBillService.dismiss(c, user, shipmentId, id, "storage", { how: "not_chargeable", reason: "goodwill for the delay" }, "manager")).rejects.toMatchObject({ code: "failed_precondition" });
    } finally {
      vi.mocked(invoicing._internalWarehouseChargeList).mockImplementation(async () => ({ lines: lines.list, others: [] }));
    }
  });

  // Review of fix step 4, B-M3: storage set aside as "already billed" came back the next day in full.
  it("storage set aside and grown: the row keeps the set-aside, and Add bills only the days since", async () => {
    const { c, shipmentId, id } = await stored();
    await chargesToBillService.dismiss(c, user, shipmentId, id, "storage", { how: "billed", reason: "typed by hand for the live period" });
    // One more day in the warehouse: six chargeable days.
    await gateMovementRepository.update(id, c, { loadInDate: addDays(pragueDate(new Date()), -12) });
    const grown = await chargesToBillService.forShipment(c, shipmentId);
    expect(grown.positions[0]!.charges[0]).toMatchObject({ key: "storage", qty: 6, dismissed: null, setAsideBefore: { how: "billed", reason: "typed by hand for the live period", days: 5, moreDays: 1, moreAmountCzk: 220 } });
    await chargesToBillService.accept(c, user, shipmentId, id, "storage");
    expect(lines.accept).toHaveBeenLastCalledWith(expect.objectContaining({ ref: `warehouse:${id}:storage`, qty: 1, unitPrice: 220, description: expect.stringMatching(/the 1 day since 5 were set aside$/) }));
    const after = await chargesToBillService.forShipment(c, shipmentId);
    expect(after.positions[0]!.charges[0]).toMatchObject({ accepted: { qty: 1, amount: 220 }, differsByCzk: null });
  });

  it("every day of it is added only when asked for", async () => {
    const { c, shipmentId, id } = await stored();
    await chargesToBillService.dismiss(c, user, shipmentId, id, "storage", { how: "billed", reason: "typed by hand for the live period" });
    await gateMovementRepository.update(id, c, { loadInDate: addDays(pragueDate(new Date()), -12) });
    await chargesToBillService.accept(c, user, shipmentId, id, "storage", undefined, { allDays: true });
    expect(lines.accept).toHaveBeenLastCalledWith(expect.objectContaining({ qty: 6, unitPrice: 220 }));
  });

  // Review of fix step 4: 5 days set aside and "add all 6" left the set-aside standing; the Storage settled tick then
  // counted 11 days settled (the line's 6 and the 5 set aside), and days 7 to 11 never opened the line again.
  it("every day added takes the set-aside back: the tick settles the line's six days, and the next day opens the line again", async () => {
    const { c, shipmentId, id } = await stored();
    await chargesToBillService.dismiss(c, user, shipmentId, id, "storage", { how: "billed", reason: "typed by hand for the live period" });
    await gateMovementRepository.update(id, c, { loadInDate: addDays(pragueDate(new Date()), -12) });
    const added = await chargesToBillService.accept(c, user, shipmentId, id, "storage", undefined, { allDays: true });
    expect(added.positions[0]!.charges[0]).toMatchObject({ key: "storage", qty: 6, accepted: { qty: 6 }, differsByCzk: null, dismissed: null, setAsideBefore: null });
    const m = await gateMovementService.get(id, c);
    expect(m.events.slice(-2)).toMatchObject([{ kind: "chargeProposedAgain", charge: "storage" }, { kind: CHARGE_ACCEPTED_EVENT }]);
    await gateMovementRepository.update(id, c, { releaseGates: m.releaseGates.map((g) => (g.g === "Storage settled" ? { ...g, s: "Pending" as const, note: "" } : g)) });
    const ticked = await gateMovementService.setReleaseGate(id, c, user, "Storage settled", true, { how: "invoiced", sellingId: lines.list.at(-1)!.sellingId });
    expect(ticked.events.at(-1)).toMatchObject({ kind: "releaseGate", days: 6 });
    expect(await reopenChargeableStorage(c, new Date(Date.now() + 86_400_000))).toBe(1);
  });

  // Mock test of system-31: storage a manager waived at the gate was still offered, and one click billed it.
  // The pinned clock moves in steps of 20 ms: a second passes after the waiver, or a line added next can carry its very
  // moment and count as one from before it.
  const waive = async (id: string, c: string, amountCzk: number) => {
    const waived = await gateMovementService.setReleaseGate(id, c, user, "Storage settled", true, { how: "waived", reason: "our own delay", amountCzk }, "manager");
    vi.setSystemTime(Date.now() + 1000);
    return waived;
  };
  const stay = (id: string, c: string, days: number) => gateMovementRepository.update(id, c, { loadInDate: addDays(pragueDate(new Date()), -6 - days) });
  const pending = async (id: string, c: string) => {
    const m = await gateMovementService.get(id, c);
    await gateMovementRepository.update(id, c, { releaseGates: m.releaseGates.map((g) => (g.g === "Storage settled" ? { ...g, s: "Pending" as const, note: "" } : g)) });
  };

  it("storage waived at the gate is not offered and not added, until the waiver is taken back", async () => {
    const { c, shipmentId, id } = await stored();
    await pending(id, c);
    await waive(id, c, 1100);
    const card = await chargesToBillService.forShipment(c, shipmentId);
    expect(card.positions[0]!.charges[0]).toMatchObject({ key: "storage", dismissed: { how: "waived", reason: "our own delay" }, waived: { amountCzk: 1100, days: 5, leftDays: 0, leftCzk: 0 } });
    for (const opts of [{}, { allDays: true }]) {
      await expect(chargesToBillService.accept(c, user, shipmentId, id, "storage", undefined, opts)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/CZK 1,100 was waived at the gate/) });
    }
    expect(lines.accept).not.toHaveBeenCalled();

    await gateMovementService.setReleaseGate(id, c, user, "Storage settled", false, undefined, "manager");
    await chargesToBillService.accept(c, user, shipmentId, id, "storage");
    expect(lines.accept).toHaveBeenLastCalledWith(expect.objectContaining({ qty: 5, unitPrice: 220 }));
  });

  it("only the days after the waiver are added, and the storage line then settles the whole storage", async () => {
    const { c, shipmentId, id } = await stored();
    await pending(id, c);
    await waive(id, c, 1100);
    await stay(id, c, 7);
    await chargesToBillService.accept(c, user, shipmentId, id, "storage", undefined, { allDays: true });
    expect(lines.accept).toHaveBeenLastCalledWith(expect.objectContaining({ qty: 2, unitPrice: 220, description: expect.stringMatching(/the 2 days not waived$/) }));
    const card = await chargesToBillService.forShipment(c, shipmentId);
    expect(card.positions[0]!.charges[0]).toMatchObject({ accepted: { qty: 2, amount: 440 }, differsByCzk: null, waived: { leftDays: 0, onSellingCzk: 0 } });
    // Two billed days and five waived ones are all seven: the tick on that line is taken.
    await pending(id, c);
    const ticked = await gateMovementService.setReleaseGate(id, c, user, "Storage settled", true, { how: "invoiced", sellingId: lines.list.at(-1)!.sellingId });
    expect(ticked.events.at(-1)).toMatchObject({ kind: "releaseGate", days: 7 });
  });

  it("days waived after the invoice are not added as days since it", async () => {
    const { c, shipmentId, id } = await stored();
    await chargesToBillService.accept(c, user, shipmentId, id, "storage");
    Object.assign(lines.list[0]!, { invoiced: true, addedAt: new Date(Date.now() - 60_000).toISOString() });
    await stay(id, c, 7);
    await pending(id, c);
    await waive(id, c, 440);
    const card = await chargesToBillService.accept(c, user, shipmentId, id, "storage", undefined, { moreDays: true });
    expect(card).toMatchObject({ created: false, positions: [{ charges: [{ accepted: { qty: 5 }, moreDaysToAdd: null, differsByCzk: null, waived: { onSellingCzk: 0 } }] }] });
    expect(lines.accept).toHaveBeenCalledTimes(1);
  });

  // Review of fix step 4: a charge added to Selling dropped off the card once its work was voided, and went on billing.
  it("keeps a line on Selling whose work was voided since on the card, withdrawn, never to add", async () => {
    const { c, shipmentId, id } = await stored();
    await gateMovementRepository.appendEvents(id, c, [{ kind: "tallyReceived", label: "Received at the tally", at: new Date().toISOString(), by: "Eva" }]);
    await chargesToBillService.accept(c, user, shipmentId, id, "stripping", 1500);
    await gateMovementRepository.appendEvents(id, c, [{ kind: "tallyVoided", label: "Tally voided", at: new Date().toISOString(), by: "Max" }]);
    const card = await chargesToBillService.forShipment(c, shipmentId);
    expect(card.positions[0]!.charges.map((x) => [x.key, x.withdrawn, x.accepted?.amount ?? null])).toEqual([
      ["storage", false, null],
      ["stripping", true, 1500],
    ]);
    expect(card.positions[0]!.charges[1]).toMatchObject({ ref: `warehouse:${id}:stripping`, label: "Stripping", basis: expect.stringMatching(/still bills/) });
  });

  // Review minors 5 and 9.
  it("\"not chargeable\" on priced storage is a manager's, and Invoicing not answering is said in our words", async () => {
    const { c, shipmentId, id } = await stored();
    await expect(chargesToBillService.dismiss(c, user, shipmentId, id, "storage", { how: "not_chargeable", reason: "goodwill for the delay" }, "user")).rejects.toMatchObject({
      code: "permission_denied",
      message: expect.stringMatching(/only a manager sets a priced charge aside/),
    });
    const { invoicing } = await import("~encore/clients");
    vi.mocked(invoicing._internalWarehouseChargeList).mockRejectedValueOnce(new Error("down"));
    await expect(chargesToBillService.dismiss(c, user, shipmentId, id, "storage", { how: "not_chargeable", reason: "goodwill for the delay" }, "manager")).rejects.toMatchObject({
      code: "unavailable",
      message: "Invoicing could not be asked what is on the job already — try again in a moment",
    });
    const done = await chargesToBillService.dismiss(c, user, shipmentId, id, "storage", { how: "not_chargeable", reason: "goodwill for the delay" }, "manager");
    expect(done.positions[0]!.charges[0]).toMatchObject({ dismissed: { how: "not_chargeable" } });
  });

  it("offers nothing to add when Invoicing cannot be asked", async () => {
    const { c, shipmentId } = await stored();
    const { invoicing } = await import("~encore/clients");
    vi.mocked(invoicing._internalWarehouseChargeList).mockRejectedValueOnce(new Error("down"));
    expect(await chargesToBillService.forShipment(c, shipmentId)).toMatchObject({ invoicingRead: false, positions: [{ charges: [{ key: "storage", accepted: null }] }] });
  });
});
