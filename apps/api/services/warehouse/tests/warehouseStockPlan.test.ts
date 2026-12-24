import { describe, expect, it } from "vitest";
import { bondedOpen, departureDocument, planStockSync, stockCustomsValue, type StockSyncState } from "../services/warehouseStockPlan";
import type { BondedEntryRecord, StockLineRecord, StockSyncMovement } from "../repositories/warehouseStock.repository";
import type { HouseCtx } from "../services/houses";

// Pure: no database. Runs with the warehouse tests (WAREHOUSE_DB_TESTS=1).

const T0 = new Date("2026-10-01T08:00:00Z");
const T1 = new Date("2026-10-05T12:00:00Z");
const by = { by: "Eva" };

const movement = (over: Partial<StockSyncMovement> = {}): StockSyncMovement =>
  ({
    id: "m1",
    companyId: "c1",
    createdAt: new Date("2026-09-30T08:00:00Z"),
    updatedAt: T0,
    deletedAt: null,
    gateRef: "G-1",
    warehouseTaskId: "t1",
    positionRef: "WCZ2026000123",
    visit: "příjem",
    handling: "Export",
    operationType: "LCL consolidation",
    customsMode: "SCP",
    customsStatus: "Waiting For Commercial Paperwork",
    customer: "ACME",
    pod: "SGSIN",
    colli: 10,
    packing: "Pallet",
    weightKg: 1200,
    measureCbm: 4.5,
    mrn: "",
    customsDocs: "",
    plate: "",
    freeDays: null,
    loadInDate: "",
    gateIn: null,
    gateOut: null,
    impRelease: null,
    expDraft: null,
    expReceipt: null,
    receivedAt: null,
    leftAt: null,
    leftContainerId: null,
    status: "Expected",
    ...over,
  }) as StockSyncMovement;

const state = (m: StockSyncMovement, over: Partial<StockSyncState> = {}): StockSyncState => ({
  m,
  house: null,
  leftContainerNumber: "",
  line: null,
  manualLine: false,
  entry: null,
  manualEntry: false,
  ...over,
});

// The line / entry as the plan would leave them, to feed the next step.
const lineFrom = (plan: ReturnType<typeof planStockSync>, prev: StockLineRecord | null = null): StockLineRecord =>
  ({ id: "l1", location: "", status: "Available", consol: "", closedAt: null, closedReason: "", ...prev, ...plan.line?.insert, ...plan.line?.update }) as StockLineRecord;
const entryFrom = (plan: ReturnType<typeof planStockSync>, prev: BondedEntryRecord | null = null): BondedEntryRecord =>
  ({ id: "e1", mrn: "", balance: 0, dischargedAt: null, dischargeRef: "", voidedReason: "", ...prev, ...plan.entry?.insert, ...plan.entry?.update }) as BondedEntryRecord;

describe("stock line from the gate", () => {
  it("inbound: no line before the WH receipt; the receipt opens one, the WH release closes it", () => {
    expect(planStockSync(state(movement({ gateIn: T0, expDraft: T0 })), by)).toMatchObject({ line: null, movements: [], lineChange: null });

    const m = movement({ gateIn: T0, expDraft: T0, expReceipt: T0, status: "In Warehouse" });
    const open = planStockSync(state(m), by);
    expect(open.lineChange).toBe("none->open");
    expect(open.line?.insert).toMatchObject({
      source: "auto",
      movementId: "m1",
      taskId: "t1",
      job: "WCZ2026000123",
      pieces: 10,
      weightKg: 1200,
      cbm: 4.5,
      packageType: "Pallet",
      receivedAt: "2026-10-01",
      freeDays: 7,
      customs: "Free circulation",
      status: "Available",
    });
    expect(open.movements).toHaveLength(1);
    expect(open.movements[0]).toMatchObject({ type: "Receipt", job: "WCZ2026000123", pieces: 10, source: "auto", userName: "Eva", reference: "WH receipt" });

    // Run again on the line it made: nothing new in the audit trail (idempotent).
    const line = lineFrom(open);
    const again = planStockSync(state(m, { line }), by);
    expect(again.lineChange).toBeNull();
    expect(again.movements).toEqual([]);

    // A user put it On hold at A-04-2: the sync keeps both.
    const held = { ...line, status: "On hold", location: "A-04-2" };
    expect(planStockSync(state(m, { line: held }), by).line?.update).not.toHaveProperty("status");
    expect(planStockSync(state(m, { line: held }), by).line?.update).not.toHaveProperty("location");

    const released = planStockSync(state({ ...m, impRelease: T1, gateOut: T1, status: "Released" }, { line: held }), by);
    expect(released.lineChange).toBe("open->left");
    expect(released.line?.update).toMatchObject({ status: "Picked", closedAt: T1, closedReason: "WH release" });
    expect(released.movements[0]).toMatchObject({ type: "Pick", fromLocation: "A-04-2" });
  });

  it("a voided receipt voids the line; a new receipt opens the same line again", () => {
    const m = movement({ gateIn: T0, expDraft: T0, expReceipt: T0 });
    const line = lineFrom(planStockSync(state(m), by));
    const voided = planStockSync(state({ ...m, expReceipt: null }, { line }), { by: "Boss", why: "WH receipt voided: wrong position" });
    expect(voided.lineChange).toBe("open->voided");
    expect(voided.line?.update).toMatchObject({ status: "Voided", closedReason: "WH receipt voided: wrong position" });
    expect(voided.movements[0]).toMatchObject({ type: "Adjustment", reference: "Voided — WH receipt voided: wrong position" });

    const reopened = planStockSync(state(m, { line: lineFrom(voided, line) }), by);
    expect(reopened.lineChange).toBe("voided->open");
    expect(reopened.line?.insert).toBeUndefined();
    expect(reopened.line?.update).toMatchObject({ status: "Available", closedAt: null, closedReason: "" });
    expect(reopened.movements[0]).toMatchObject({ type: "Adjustment" });
  });

  it("outbound: the stripping tally tick opens the line with the counted pieces and location", () => {
    const m = movement({ visit: "výdej", handling: "Import", receivedAt: T0, loadInDate: "2026-10-01", colli: 10 });
    const house = {
      container: { id: "k1", number: "MSKU 611 902-7", direction: "Unloading", gateInAt: T0 },
      link: { addedBy: "u", tallyOutcome: "received", tallyPieces: 9, tallyLocation: "b-12", stuffedAt: null, tickedAt: T0 },
      links: [],
    } as unknown as HouseCtx;
    const plan = planStockSync(state(m, { house }), by);
    expect(plan.line?.insert).toMatchObject({ pieces: 9, location: "B-12", receivedAt: "2026-10-01" });
    expect(plan.movements[0]).toMatchObject({ type: "Receipt", reference: "Ticked off at the stripping tally — MSKU 611 902-7", toLocation: "B-12" });
    // With a container the typed date alone is no receipt (the tally is).
    const notTicked = { ...house, link: { ...house.link, tallyOutcome: "" } } as unknown as HouseCtx;
    expect(planStockSync(state({ ...m, receivedAt: null }, { house: notTicked }), by).line).toBeNull();
    // Without a container the "Received in warehouse" date is the receipt.
    expect(planStockSync(state({ ...m, receivedAt: null }), by).lineChange).toBe("none->open");
  });

  it("an export WH receipt that counted the cargo reads WH receipt in the audit trail (WC-0926)", () => {
    const stamp = { kind: "expReceipt", label: "WH receipt", at: T0.toISOString(), by: "Eva", receipt: { pieces: 12, condition: "", location: "a-04-2" } };
    const plan = planStockSync(state(movement({ colli: 12, gateIn: T0, expDraft: T0, expReceipt: T0, status: "In Warehouse", events: [stamp] })), by);
    expect(plan.movements[0]).toMatchObject({ type: "Receipt", reference: "WH receipt", toLocation: "A-04-2", pieces: 12 });
  });

  // Q19: loose import cargo (no container) received by its receipt — counted pieces and location.
  it("loose import cargo received by its receipt: the counted pieces and location, on the line and the bonded entry", () => {
    const receipt = { kind: "positionReceived", label: "Received", at: T0.toISOString(), by: "Eva", receipt: { pieces: 8, condition: "Damaged packaging", location: "a-03-2" } };
    const m = movement({ visit: "výdej", handling: "Import", customsMode: "RDT", receivedAt: T0, loadInDate: "2026-10-01", events: [receipt] });
    const plan = planStockSync(state(m), by);
    expect(plan.line?.insert).toMatchObject({ pieces: 8, location: "A-03-2", receivedAt: "2026-10-01" });
    expect(plan.movements[0]).toMatchObject({ type: "Receipt", reference: "Receipt in the warehouse (no container)", toLocation: "A-03-2", pieces: 8 });
    expect(plan.entry?.insert).toMatchObject({ pieces: 8, balance: 8 });
    // Not counted: the expected pieces; a voided receipt gives the typed date's plain receipt back.
    const uncounted = { ...receipt, receipt: { pieces: null, condition: "", location: "" } };
    expect(planStockSync(state({ ...m, events: [uncounted] }), by).line?.insert).toMatchObject({ pieces: 10, location: "" });
    const voided = { kind: "positionReceiptVoided", label: "Receipt voided", at: T1.toISOString(), by: "Ota" };
    const back = planStockSync(state({ ...m, receivedAt: null, events: [receipt, voided] }), by);
    expect(back.line?.insert).toMatchObject({ pieces: 10, location: "" });
    expect(back.movements[0]).toMatchObject({ reference: "Received in warehouse" });
  });

  // Mock council S11-2: a receipt voided and done again at another rack.
  it("a voided receipt clears the line's location; the receipt done again puts the new one on it", () => {
    const receipt = (at: Date, location: string) => ({ kind: "positionReceived", label: "Received", at: at.toISOString(), by: "Eva", receipt: { pieces: 8, condition: "Good", location } });
    const voided = { kind: "positionReceiptVoided", label: "Receipt voided", at: T1.toISOString(), by: "Ota" };
    const m = movement({ visit: "výdej", handling: "Import", receivedAt: T0, loadInDate: "", events: [receipt(T0, "a-03-2")] });
    const line = lineFrom(planStockSync(state(m), by));
    expect(line.location).toBe("A-03-2");
    const voidedState = state({ ...m, receivedAt: null, events: [receipt(T0, "a-03-2"), voided] }, { line });
    const voidPlan = planStockSync(voidedState, { ...by, why: "receipt voided: wrong rack", countVoided: true });
    expect(voidPlan.line?.update).toMatchObject({ status: "Voided", location: "", closedReason: "receipt voided: wrong rack" });
    const voidedLine = lineFrom(voidPlan, line);
    const T2 = new Date("2026-10-06T09:00:00Z");
    const redone = planStockSync(state({ ...m, receivedAt: T2, events: [receipt(T0, "a-03-2"), voided, receipt(T2, "b-02")] }, { line: voidedLine }), by);
    expect(redone.line?.update).toMatchObject({ status: "Available", location: "B-02" });
    // A line voided before this fix still holds the old location: the count done again replaces it.
    const old = planStockSync(state({ ...m, receivedAt: T2, events: [receipt(T0, "a-03-2"), voided, receipt(T2, "b-02")] }, { line: { ...voidedLine, location: "A-03-2" } }), by);
    expect(old.line?.update).toMatchObject({ location: "B-02" });
    // An archived position keeps its line's location for a restore.
    expect(planStockSync(state({ ...m, deletedAt: T1 }, { line }), by).line?.update).not.toHaveProperty("location");
  });

  // Review of S11-2: only the void of the count that set the location clears it.
  it("another void keeps the line's location, and the line reopens where it was", () => {
    const receipt = { kind: "positionReceived", label: "Received", at: T0.toISOString(), by: "Eva", receipt: { pieces: 8, condition: "Good", location: "a-03-2" } };
    const m = movement({ visit: "výdej", handling: "Import", receivedAt: T0, loadInDate: "", events: [receipt] });
    // A person moved the cargo to C-01 since the count.
    const line = { ...lineFrom(planStockSync(state(m), by)), location: "C-01" };
    // The line voided by something else than its count (here a changed gate record takes the receipt away).
    const voidPlan = planStockSync(state({ ...m, receivedAt: null, events: [] }, { line }), { ...by, why: "gate record changed" });
    expect(voidPlan.line?.update).toMatchObject({ status: "Voided", closedReason: "gate record changed" });
    expect(voidPlan.line?.update).not.toHaveProperty("location");
    // Back in stock: where the person put it, not the count's location.
    const back = planStockSync(state(m, { line: lineFrom(voidPlan, line) }), by);
    expect(back.line?.update).toMatchObject({ status: "Available" });
    expect(back.line?.update).not.toHaveProperty("location");
    // A tally void that was not of a received tick (countVoided false) keeps it too.
    expect(planStockSync(state({ ...m, receivedAt: null, events: [] }, { line }), { ...by, why: "tally voided: wrong house", countVoided: false }).line?.update).not.toHaveProperty("location");
  });

  // User council c7: import cargo waiting for its paperwork read "Free circulation".
  it("import cargo customs has not cleared is 'Not cleared' under SCP, free circulation once cleared", () => {
    const m = movement({ visit: "výdej", handling: "Import", receivedAt: T0, loadInDate: "2026-10-01" });
    expect(planStockSync(state(m), by).line?.insert).toMatchObject({ customs: "Not cleared", customsRegime: "" });
    const cleared = planStockSync(state({ ...m, customsStatus: "Customs Cleared/Released" }), by);
    expect(cleared.line?.insert).toMatchObject({ customs: "Free circulation", customsRegime: "" });
    expect(stockCustomsValue({ visit: "příjem", customsStatus: "Waiting For Commercial Paperwork" }, "")).toBe("Free circulation");
    expect(stockCustomsValue({ visit: "příjem", customsStatus: "Customs Cleared/Released" }, "")).toBe("Export cleared");
    expect(stockCustomsValue({ visit: "výdej", customsStatus: "Waiting For Commercial Paperwork" }, "Transit T1")).toBe("T1 bonded");
  });

  it("inbound stuffed in an export container: Allocated to it, then Load at its gate-out", () => {
    const m = movement({ gateIn: T0, expDraft: T0, expReceipt: T0 });
    const house = {
      container: { id: "k2", number: "TGHU 123", direction: "Loading", gateInAt: T0 },
      link: { addedBy: "u", tallyOutcome: "", stuffedAt: T1 },
      links: [],
    } as unknown as HouseCtx;
    const line = lineFrom(planStockSync(state(m), by));
    const stuffed = planStockSync(state(m, { line, house }), by);
    expect(stuffed.line?.update).toMatchObject({ status: "Allocated", consol: "TGHU 123" });
    const unstuffed = { ...house, link: { ...house.link, stuffedAt: null } } as unknown as HouseCtx;
    expect(planStockSync(state(m, { line: lineFrom(stuffed, line), house: unstuffed }), by).line?.update).toMatchObject({ status: "Available", consol: "" });
    const gone = planStockSync(state({ ...m, leftAt: T1, leftContainerId: "k2", status: "Released" }, { line: lineFrom(stuffed, line), house, leftContainerNumber: "TGHU 123" }), by);
    expect(gone.line?.update).toMatchObject({ status: "Picked", closedReason: "Left in container TGHU 123" });
    expect(gone.movements[0]).toMatchObject({ type: "Load", toLocation: "TGHU 123" });
  });

  it("an archived position voids its line; a manual line linked to it means no automatic line", () => {
    const m = movement({ gateIn: T0, expDraft: T0, expReceipt: T0 });
    const line = lineFrom(planStockSync(state(m), by));
    expect(planStockSync(state({ ...m, deletedAt: T1 }, { line }), by).line?.update).toMatchObject({ status: "Voided", closedReason: "Position archived" });
    const manual = planStockSync(state(m, { manualLine: true }), by);
    expect(manual).toMatchObject({ line: null, skippedManual: true, movements: [] });
  });
});

describe("bonded register from the gate", () => {
  const t1 = movement({ visit: "výdej", handling: "Import", customsMode: "T1", mrn: "26cz510000001234a7", customsDocs: "T1 26CZ…", receivedAt: T0, loadInDate: "2026-10-01" });

  it("T1 cargo opens an entry at the receipt with the 90-day deadline; WH release discharges it", () => {
    const open = planStockSync(state(t1), by);
    expect(open.entryChange).toBe("none->open");
    expect(open.entry?.insert).toMatchObject({
      source: "auto",
      regime: "Transit T1",
      mrn: "26CZ510000001234A7",
      entryDate: "2026-10-01",
      enteredAt: T0,
      deadline: "2026-12-30",
      pieces: 10,
      balance: 10,
    });
    expect(open.line?.insert).toMatchObject({ customs: "T1 bonded", customsRegime: "Transit T1" });
    const entry = entryFrom(open);
    const done = planStockSync(state({ ...t1, impRelease: T1 }, { entry, line: lineFrom(open) }), by);
    expect(done.entryChange).toBe("open->discharged");
    // The reference is the customs document; how the goods left is in the discharge text.
    expect(done.entry?.update).toMatchObject({ balance: 0, dischargedAt: T1, dischargeRef: "26CZ510000001234A7 · T1 26CZ…" });
    expect(done.entry?.update?.discharge).toContain("26CZ510000001234A7 · T1 26CZ… · WH release");
  });

  it("customs cleared in the warehouse discharges; SCP opens nothing; a voided receipt voids", () => {
    const entry = entryFrom(planStockSync(state(t1), by));
    const cleared = planStockSync(state({ ...t1, customsStatus: "Customs Cleared/Released" }, { entry }), by);
    expect(cleared.entry?.update).toMatchObject({ balance: 0, dischargeRef: "26CZ510000001234A7 · T1 26CZ…" });
    expect(cleared.entry?.update?.discharge).toContain("customs cleared/released");
    expect(cleared.line?.insert).toMatchObject({ customs: "Free circulation", customsRegime: "" });
    expect(planStockSync(state({ ...t1, customsMode: "SCP" }), by).entry).toBeNull();
    const voided = planStockSync(state({ ...t1, receivedAt: null, loadInDate: "" }, { entry }), { by: "Boss", why: "tally voided: wrong house" });
    expect(voided.entryChange).toBe("open->voided");
    expect(voided.entry?.update).toMatchObject({ balance: 0, voidedReason: "tally voided: wrong house" });
    // Received again: the same entry opens again.
    const back = planStockSync(state(t1, { entry: entryFrom(voided, entry) }), by);
    expect(back.entryChange).toBe("voided->open");
    expect(back.entry?.update).toMatchObject({ voidedReason: "", dischargedAt: null, balance: 10 });
  });

  it("an entry opened with 0 pieces stays open (no spurious change) and is discharged when the position leaves", () => {
    const zero = { ...t1, colli: 0 };
    const open = planStockSync(state(zero), by);
    expect(open.entry?.insert).toMatchObject({ pieces: 0, balance: 0 });
    const entry = entryFrom(open);
    const again = planStockSync(state(zero, { entry, line: lineFrom(open) }), by);
    expect(again.entryChange).toBeNull();
    const done = planStockSync(state({ ...zero, impRelease: T1 }, { entry, line: lineFrom(open) }), by);
    expect(done.entryChange).toBe("open->discharged");
    expect(done.entry?.update).toMatchObject({ dischargedAt: T1, dischargeRef: "26CZ510000001234A7 · T1 26CZ…" });
    expect(done.entry?.update?.discharge).toContain("WH release");
  });

  // Mock test CU30-2105: the entry kept the first number, also in its discharge reference.
  it("a corrected arrival MRN reaches the open entry and the discharge; one taken away keeps the entry's", () => {
    const entry = entryFrom(planStockSync(state(t1), by));
    const other = "26CZ510000009999A1";
    expect(planStockSync(state({ ...t1, mrn: other }, { entry }), by).entry?.update).toMatchObject({ mrn: other });
    expect(planStockSync(state({ ...t1, mrn: "" }, { entry }), by).entry?.update ?? {}).not.toHaveProperty("mrn");
    expect(planStockSync(state({ ...t1, mrn: other, impRelease: T1 }, { entry }), by).entry?.update).toMatchObject({ mrn: other, dischargeRef: `${other} · T1 26CZ…` });
  });

  // N10: a T1 gone in its container under its onward MRN stood in the cockpit as left with no document.
  it("the discharge names the MRN the goods left under, never one that does not count", () => {
    const onward = "26CZ510000007777A1";
    const bare = { ...t1, mrn: "", customsDocs: "", departureMrn: onward, departureMrnBy: "Eva" };
    const entry = entryFrom(planStockSync(state(bare), by));
    expect(planStockSync(state({ ...bare, impRelease: T1 }, { entry }), by).entry?.update).toMatchObject({ dischargeRef: onward });
    expect(departureDocument({ ...bare, departureMrnBy: "Shipments" })).toBe("");
    expect(departureDocument({ ...bare, departureMrnBy: "Shipments", customsStatus: "Customs Cleared/Released" })).toBe(onward);
    expect(departureDocument({ ...bare, mrn: onward })).toBe("");
    expect(departureDocument({ ...bare, visit: "příjem", mrn: onward })).toBe(onward);
    expect(departureDocument({ ...bare, departureMrn: "T1 follows" })).toBe("");
  });

  // Mock test CU30-2119 / 2101: an entry of 0 colli read "Discharged" from the first moment.
  it("an entry of 0 colli is open until it is discharged", () => {
    const auto = { source: "auto", voidedReason: "", dischargedAt: null, balance: 0, pieces: 0, discharge: "" };
    expect(bondedOpen(auto)).toBe(true);
    expect(bondedOpen({ ...auto, dischargedAt: T1 })).toBe(false);
    expect(bondedOpen({ ...auto, voidedReason: "wrong house" })).toBe(false);
    const manual = { ...auto, source: "manual" };
    expect(bondedOpen(manual)).toBe(true);
    expect(bondedOpen({ ...manual, discharge: "2026-10-05 · 40 00 release" })).toBe(false);
    expect(bondedOpen({ ...manual, pieces: 5 })).toBe(false);
    expect(bondedOpen({ ...manual, pieces: 5, balance: 2 })).toBe(true);
  });

  it("a bonded storage operation is a customs warehouse: no deadline; MRN filled in later", () => {
    const m = movement({ operationType: "Cargo storage (bonded)", gateIn: T0, expDraft: T0, expReceipt: T0 });
    const open = planStockSync(state(m), by);
    expect(open.entry?.insert).toMatchObject({ regime: "Customs warehouse", deadline: "", mrn: "", procedure: "71 00 — customs warehousing" });
    const entry = entryFrom(open);
    expect(planStockSync(state({ ...m, mrn: "26CZ00000000000001" }, { entry }), by).entry?.update).toMatchObject({ mrn: "26CZ00000000000001" });
  });
});
