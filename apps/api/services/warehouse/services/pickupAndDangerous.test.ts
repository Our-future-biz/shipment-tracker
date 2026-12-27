import { describe, expect, it } from "vitest";
import { collectionOf, PAYMENT_UNCHECKED_WAIT, PAYMENT_WAIT, pickupCollection, pickupPaymentOf, pickupWaitingFor, withPayment } from "./pickupReady";
import { warehouseStates, type StateExtras, type StateRecord } from "./warehouseState";
import { dangerousChange, dangerousNoticePayload, dangerousToTell, unNumberTold } from "./gateDangerous";
import { pickupCollectionFromInput, readPickup } from "./pickupPin";
import { liveOverrideRequest } from "./releaseProof";

// Test Council, fix step 4, slice S5: "ready for pick-up" asks the money and who collects (S5-01,
// S5-02), the dangerous-goods mark at the gate (S5-04), and what the sailing reads of a house in a
// box or kept behind (S5-05, S5-06). Pure.

const T0 = new Date("2026-11-26T08:00:00Z");
const OK = (g: string) => ({ g, s: "OK" });
/** An LCL import record, received, every release line clear but the PIN: ready by the lines. */
const ready = { handling: "Import", status: "In Warehouse", overridden: false, customsMode: "SCP", visit: "výdej", mrn: "", departureMrn: "26CZ51000012345678", releaseGates: [OK("B/L / release order"), OK("Customs"), OK("Charges"), OK("Storage settled"), { g: "Pick-up PIN verified", s: "Pending" }], gateIn: T0, receivedAt: T0, expReceipt: null, impRelease: null, leftAt: null, gateOut: null };

describe("ready for pick-up asks the money as the WH release does (S5-01)", () => {
  it("reads the stop's verdict for a plain user", () => {
    expect(pickupPaymentOf({ override: null }, true, false)).toBe("clear");
    expect(pickupPaymentOf({ refusal: "on prepayment and not paid" }, true, false)).toBe("held");
    // Invoicing could not be asked, or let through with part not checked: never clear.
    expect(pickupPaymentOf({ refusal: "could not be checked" }, false, false)).toBe("unchecked");
    expect(pickupPaymentOf({ override: null }, false, true)).toBe("unchecked");
    expect(pickupPaymentOf({ override: null }, true, true)).toBe("unchecked");
  });

  it("names payment as what the pick-up waits for - the case the lines alone called ready", () => {
    const byLines = pickupWaitingFor(ready as never);
    expect(byLines).toEqual([]);
    expect(withPayment(byLines, "held")).toEqual([PAYMENT_WAIT]);
    expect(withPayment(byLines, "unchecked")).toEqual([PAYMENT_UNCHECKED_WAIT]);
    expect(withPayment(byLines, "clear")).toEqual([]);
    // Not asked (a list): the lines stand as they are.
    expect(withPayment(byLines, null)).toEqual([]);
  });

  it("asks nothing of cargo that waits for a line, or where the question does not arise", () => {
    expect(withPayment(["Customs"], "held")).toEqual(["Customs"]);
    expect(withPayment(null, "held")).toBeNull();
  });

  const rec = (more: Partial<StateRecord> = {}): StateRecord & { shipmentId: string } => ({ ...(ready as never as StateRecord), id: "m1", ref: "WCZ1", createdAt: T0, shipmentId: "s1", ...more });
  const extra = (more: Partial<StateExtras>): Map<string, StateExtras> => new Map([["m1", { reweigh: null, remeasured: null, storage: { started: false, stopped: false, chargeableDays: 0, estimatedCzk: 0 }, ...more }]]);

  it("answers the sailing 'ready, payment not asked', and the customer's page 'received, waiting for payment'", () => {
    expect(warehouseStates([rec()], new Map())[0]).toMatchObject({ state: "ready", waitingFor: [], payment: "not_asked", collection: "unknown" });
    expect(warehouseStates([rec()], new Map(), extra({ payment: "clear", collection: "customer" }))[0]).toMatchObject({ state: "ready", payment: "clear", collection: "customer" });
    expect(warehouseStates([rec()], new Map(), extra({ payment: "held" }))[0]).toMatchObject({ state: "received", waitingFor: [PAYMENT_WAIT], payment: "held" });
    expect(warehouseStates([rec()], new Map(), extra({ payment: "unchecked" }))[0]).toMatchObject({ state: "received", waitingFor: [PAYMENT_UNCHECKED_WAIT], payment: "unchecked" });
  });

  it("tells the sailing the box a house is in and whether export cargo is still at the hub (S5-05, S5-06)", () => {
    const exp = rec({ handling: "Export", visit: "příjem", receivedAt: null, expReceipt: T0 } as never);
    expect(warehouseStates([exp], new Map(), extra({ box: { number: "MSCU6119027", stuffed: true } }))[0]).toMatchObject({ state: "received", box: { number: "MSCU6119027", stuffed: true }, stillAtHub: true });
    // Left in the box: released, in no box, not at the hub.
    expect(warehouseStates([{ ...exp, leftAt: T0 }], new Map(), extra({ box: { number: "MSCU6119027", stuffed: true } }))[0]).toMatchObject({ state: "released", box: null, stillAtHub: false });
    // Not arrived yet, and import cargo waiting for its driver, are not "kept behind".
    expect(warehouseStates([{ ...exp, gateIn: null, expReceipt: null }], new Map())[0]).toMatchObject({ state: "expected", stillAtHub: false });
    expect(warehouseStates([rec()], new Map())[0]!.stillAtHub).toBe(false);
  });
});

// Review 5, M1: cargo that came in two deliveries has two gate records - the newest alone must not decide.
describe("a shipment with two warehouse records (Review 5, M1)", () => {
  const exp = (id: string, createdAt: string, more: Partial<StateRecord> = {}): StateRecord & { shipmentId: string } =>
    ({ ...(ready as never as StateRecord), handling: "Export", visit: "příjem", receivedAt: null, expReceipt: T0, id, ref: `WCZ-${id}`, createdAt: new Date(createdAt), shipmentId: "s1", ...more }) as never;
  const none: StateExtras = { reweigh: null, remeasured: null, storage: { started: false, stopped: false, chargeableDays: 0, estimatedCzk: 0 } };

  it("names the box the older part is stuffed in, though the newer part is in none", () => {
    const [s] = warehouseStates([exp("old", "2026-11-20T08:00:00Z"), exp("new", "2026-11-24T08:00:00Z")], new Map(), new Map<string, StateExtras>([["old", { ...none, box: { number: "MSCU6119027", stuffed: true } }], ["new", none]]));
    expect(s).toMatchObject({ movementId: "new", more: 1, box: { number: "MSCU6119027", stuffed: true }, stillAtHub: true });
  });

  it("says still at the hub while one part was kept behind, though the newer part left with the box", () => {
    const [s] = warehouseStates([exp("old", "2026-11-20T08:00:00Z"), exp("new", "2026-11-24T08:00:00Z", { leftAt: T0 })], new Map());
    expect(s).toMatchObject({ state: "released", more: 1, stillAtHub: true, box: null });
    // Both left: nothing is at the hub, and a box that went with a part that left is not named.
    const [gone] = warehouseStates([exp("old", "2026-11-20T08:00:00Z", { leftAt: T0 }), exp("new", "2026-11-24T08:00:00Z", { leftAt: T0 })], new Map(), new Map<string, StateExtras>([["old", { ...none, box: { number: "MSCU6119027", stuffed: true } }]]));
    expect(gone).toMatchObject({ stillAtHub: false, box: null });
  });

  it("prefers the box a part is stuffed in to one a part is only planned in", () => {
    const [s] = warehouseStates([exp("old", "2026-11-20T08:00:00Z"), exp("new", "2026-11-24T08:00:00Z")], new Map(), new Map<string, StateExtras>([["new", { ...none, box: { number: "TGHU1111110", stuffed: false } }], ["old", { ...none, box: { number: "MSCU6119027", stuffed: true } }]]));
    expect(s!.box).toEqual({ number: "MSCU6119027", stuffed: true });
  });
});

// Review 5, M5: a mark set when the record is made, or before it is linked to its job, reaches the job - once.
describe("whom a save owes the word of dangerous goods (Review 5, M5)", () => {
  it("is the record's shipment when the mark is set, when a marked record gets its link, and when it is made linked and marked", () => {
    expect(dangerousToTell({ dangerousGoods: null, shipmentId: "s1" }, { dangerousGoods: true, shipmentId: "s1" })).toBe("s1");
    expect(dangerousToTell({ dangerousGoods: true, shipmentId: null }, { dangerousGoods: true, shipmentId: "s1" })).toBe("s1");
    expect(dangerousToTell(null, { dangerousGoods: true, shipmentId: "s1" })).toBe("s1");
    // Marked and linked in the same save.
    expect(dangerousToTell({ dangerousGoods: false, shipmentId: null }, { dangerousGoods: true, shipmentId: "s1" })).toBe("s1");
  });

  it("is nobody on a later save of a record that stays marked and linked, for a record of its own, and for a mark taken off", () => {
    expect(dangerousToTell({ dangerousGoods: true, shipmentId: "s1" }, { dangerousGoods: true, shipmentId: "s1" })).toBeNull();
    expect(dangerousToTell(null, { dangerousGoods: true, shipmentId: null })).toBeNull();
    expect(dangerousToTell(null, { dangerousGoods: null, shipmentId: "s1" })).toBeNull();
    expect(dangerousToTell({ dangerousGoods: true, shipmentId: "s1" }, { dangerousGoods: false, shipmentId: "s1" })).toBeNull();
  });
});

// SHP-2575: the mark is told as it is set, before the gate can type the UN number.
describe("a UN number typed after the mark was told", () => {
  const marked = (unNumber: string, shipmentId: string | null = "s1") => ({ dangerousGoods: true, shipmentId, unNumber });

  it("is told when filled in, and again when corrected, saying what it was", () => {
    expect(dangerousToTell(marked(""), marked("UN1263 paint"))).toBe("s1");
    expect(unNumberTold(marked(""), marked(" UN1263 paint "))).toBe("UN1263 paint");
    expect(dangerousToTell(marked("UN1263"), marked("UN1993"))).toBe("s1");
    expect(unNumberTold(marked("UN1263"), marked("UN1993"))).toBe("UN1993 (corrected, was UN1263)");
  });

  it("is not told again unchanged, taken out, or on a record of its own", () => {
    expect(dangerousToTell(marked("UN1263"), marked("un 1263"))).toBeNull();
    expect(dangerousToTell(marked("UN1263"), marked(""))).toBeNull();
    expect(dangerousToTell(marked("", null), marked("UN1263", null))).toBeNull();
  });

  it("is told plainly to a shipment the record is linked to in the same save", () => {
    expect(unNumberTold(marked("UN1263", null), marked("UN1993"))).toBe("UN1993");
  });
});

describe("who collects the cargo (S5-02)", () => {
  it("is what the shipment's Pick-up section says, and 'us' by itself when a Trucking trip takes it", () => {
    expect(pickupCollection("customer", false)).toBe("customer");
    expect(pickupCollection("us", false)).toBe("us");
    expect(pickupCollection("", false)).toBe("unknown");
    expect(pickupCollection(undefined, false)).toBe("unknown");
    // Our own LTL run is planned (the OUT leg, or a pick-up row, is the trip's): delivered by us, whatever was ticked.
    expect(pickupCollection("customer", true)).toBe("us");
    expect(collectionOf("anything")).toBe("");
  });

  it("is saved with the pick-up rows only when the save sends it, and only as one of the three", () => {
    expect(pickupCollectionFromInput({ rows: "[]" })).toBeUndefined();
    expect(pickupCollectionFromInput({ rows: "[]", collection: "customer" })).toBe("customer");
    expect(pickupCollectionFromInput({ rows: "[]", collection: "" })).toBe("");
    expect(pickupCollectionFromInput({ rows: "[]", collection: "the haulier" })).toBeNull();
    expect(readPickup({ rows: "[]", collection: "us" }).collection).toBe("us");
    expect(readPickup({ rows: "[]", collection: 7 }).collection).toBe("");
    expect(readPickup(null).collection).toBe("");
  });
});

describe("the dangerous-goods mark at the gate (S5-04)", () => {
  const ctx = { linked: true, isManager: false, reason: "", at: "2026-11-26T08:00:00.000Z", by: "Eva" };
  const off = { dangerousGoods: null, unNumber: "" };
  const on = { dangerousGoods: true, unNumber: "UN 3480 · class 9" };

  it("set at the gate on a linked record is logged and told to the shipment's people", () => {
    const set = dangerousChange(off, { dangerousGoods: true, unNumber: "UN 3480 · class 9" }, ctx);
    expect(set).toMatchObject({ refusal: null, tell: true, events: [{ kind: "dangerousGoods", label: "Dangerous goods marked at the gate: UN 3480 · class 9", by: "Eva" }] });
    expect(dangerousNoticePayload("WCZ2026112601", "UN 3480 · class 9")).toMatchObject({ type: "Dangerous goods", ref: "WCZ2026112601", note: "UN 3480 · class 9", held: "false" });
    // A record of its own has no shipment to tell: logged only.
    expect(dangerousChange({ dangerousGoods: false, unNumber: "" }, { dangerousGoods: true }, { ...ctx, linked: false })).toMatchObject({ tell: false, events: [{ label: "Dangerous goods marked at the gate: no UN number" }] });
  });

  it("is not switched off on a linked record by a plain user, nor by a manager without a reason", () => {
    expect(dangerousChange(on, { dangerousGoods: false }, ctx).refusal).toEqual({ denied: expect.stringMatching(/only a manager can take the mark off/) });
    expect(dangerousChange(on, { dangerousGoods: null }, ctx).refusal).toEqual({ denied: expect.any(String) });
    expect(dangerousChange(on, { dangerousGoods: false }, { ...ctx, isManager: true, reason: "no" }).refusal).toEqual({ refused: expect.stringMatching(/Say why the dangerous-goods mark is taken off/) });
    expect(dangerousChange(on, { dangerousGoods: false }, { ...ctx, isManager: true, reason: "DGD withdrawn by the shipper" })).toMatchObject({
      refusal: null,
      tell: false,
      events: [{ label: "Dangerous goods mark taken off", detail: "was UN 3480 · class 9 · reason: DGD withdrawn by the shipper" }],
    });
  });

  it("leaves a record of its own to anyone, logged, and says nothing when a save changes nothing of it", () => {
    expect(dangerousChange(on, { dangerousGoods: false }, { ...ctx, linked: false })).toMatchObject({ refusal: null, events: [{ label: "Dangerous goods mark taken off" }] });
    expect(dangerousChange(on, { dangerousGoods: true, unNumber: "UN 3480 · class 9" }, ctx)).toEqual({ refusal: null, events: [], tell: false });
    expect(dangerousChange(on, { customsMode: "T1" } as never, ctx)).toEqual({ refusal: null, events: [], tell: false });
    expect(dangerousChange(off, { dangerousGoods: false }, ctx)).toEqual({ refusal: null, events: [], tell: false });
    // The UN number corrected: logged with what it was.
    expect(dangerousChange(on, { unNumber: "UN 3481 · class 9" }, ctx)).toMatchObject({ events: [{ label: "Dangerous goods: UN 3481 · class 9", detail: "was UN 3480 · class 9" }], tell: false });
  });
});

describe("a stale override request (S5-19)", () => {
  it("is no longer there to confirm after 24 hours", () => {
    const request = { byUserId: "u1", by: "Eva", at: "2026-11-20T15:00:00.000Z", reason: "telex confirmed", lines: ["B/L / release order"] };
    expect(liveOverrideRequest(request, new Date("2026-11-21T14:59:00.000Z"))).toBe(request);
    expect(liveOverrideRequest(request, new Date("2026-11-23T08:00:00.000Z"))).toBeNull();
  });
});
