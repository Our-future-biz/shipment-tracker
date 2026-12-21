import { describe, expect, it } from "vitest";
import { formatMoney } from "./tariffs";
import type { ConsignmentDetail, ConsignmentStatus, TripDetail } from "@/hooks/useTruckingConsignments";
import {
  consignmentsEmptyText,
  CONSIGNMENT_CHIPS,
  CONSIGNMENT_FLOW,
  CONSIGNMENT_STATUS_CHIP,
  CONSIGNMENT_TILES,
  TRIP_STATUS_CHIP,
  attentionSummary,
  consignmentActions,
  consignmentLifecycle,
  consignmentViewOf,
  MARGIN_REFUSED_TEXT,
  pickupPapersText,
  pickupRunId,
  narrowedText,
  orderConfirmed,
  stopDaysUnreadText,
  jobConsignmentsHref,
  loadText,
  marginState,
  buyLabel,
  buyShown,
  buySource,
  marginText,
  nextStep,
  ORDER_CHANGED_TEXT,
  OWN_MARGIN_TEXT,
  haulierHitText,
  paperStopsText,
  reasonsBesideNotices,
  stampKindsFor,
  routeText,
  stampTimeProblem,
  tripCancelState,
  defaultCancelCause,
} from "./consignments";
import { TRIP_TILES } from "./trips";
import { formatPsc } from "./hauliers";

const NO_STAMPS = { confirmed: null, pickedUp: null, delivered: null, podReceived: null };
const MANAGER = { canCancel: true, canApproveMargin: true, ownMargin: false, canVoidStamp: true, canVoidConfirmation: true, canReturn: false };
// Any user cancels and voids the haulier's confirmation before the pick-up (Owl Council 3, D7).
const USER = { canCancel: true, canApproveMargin: false, ownMargin: false, canVoidStamp: false, canVoidConfirmation: true, canReturn: false };

type ActionInput = Parameters<typeof consignmentActions>[0];
const consignment = (status: ConsignmentStatus, extra: Partial<ActionInput> = {}): ActionInput => ({
  status,
  tripId: status === "BOOKED" ? null : "trip-1",
  belowFloor: false,
  marginApproved: false,
  marginRefused: false,
  permissions: USER,
  ...extra,
});
const trip = (extra: Partial<TripDetail> = {}) =>
  ({ status: "ORDERED", haulierStatus: "ok", haulierIssues: [], transportOrder: null, ...extra }) as Pick<TripDetail, "status" | "haulierStatus" | "haulierIssues" | "transportOrder">;

describe("status chips", () => {
  it("name every consignment and trip status", () => {
    expect(Object.keys(CONSIGNMENT_STATUS_CHIP)).toHaveLength(12);
    expect(CONSIGNMENT_STATUS_CHIP.AT_HUB.label).toBe("At our warehouse");
    expect(CONSIGNMENT_STATUS_CHIP.POD_RECEIVED.label).toBe("POD received");
    expect(CONSIGNMENT_STATUS_CHIP.CANCELLED.tone).toBe("r");
    expect(TRIP_STATUS_CHIP.IN_TRANSIT.label).toBe("In transit");
  });
});

describe("consignmentLifecycle", () => {
  const base = { createdAt: "2026-10-14T08:00:00Z", stamps: NO_STAMPS, tripId: null, podReceivedAt: null } as Pick<ConsignmentDetail, "createdAt" | "stamps" | "tripId" | "podReceivedAt">;

  it("ticks every step up to the status, with the stamp times", () => {
    const l = consignmentLifecycle({ ...base, status: "PICKED_UP", tripId: "t", stamps: { ...NO_STAMPS, pickedUp: { at: "2026-10-15T09:00:00Z", by: "Jana" } } });
    expect(l.steps.map((s) => s.done)).toEqual([true, true, true, true, true, false, false, false]);
    expect(l.steps[4]).toMatchObject({ label: "Picked up", at: "2026-10-15T09:00:00Z" });
    expect(l.at).toBe("2026-10-15T09:00:00Z");
    expect(l.steps).toHaveLength(CONSIGNMENT_FLOW.length);
  });

  it("takes the order's sent time from the trip", () => {
    const l = consignmentLifecycle({ ...base, status: "ORDERED", tripId: "t" }, { transportOrder: { sentAt: "2026-10-14T10:00:00Z", confirmedAt: null } as TripDetail["transportOrder"] });
    expect(l.steps[2]).toMatchObject({ stage: "ORDERED", at: "2026-10-14T10:00:00Z", done: true });
  });

  it("keeps what a cancelled consignment reached", () => {
    const l = consignmentLifecycle({ ...base, status: "CANCELLED", tripId: "t" });
    expect(l.label).toBe("Cancelled");
    expect(l.steps.filter((s) => s.done).map((s) => s.stage)).toEqual(["BOOKED", "PLANNED"]);
  });
});

describe("the reason a manager's Picked up needs over ended papers", () => {
  const legs = [{ kind: "PICKUP", tripId: "run-1" }, { kind: "DELIVERY", tripId: "run-2" }] as ConsignmentDetail["legs"];
  const run = (extra: Partial<TripDetail> = {}) =>
    ({ status: "ORDERED", haulierName: "Bravo Trans", haulierIssues: [{ code: "insurance_expired", severity: "block", message: "Insurance expired" }], transportOrder: null, stamps: { departed: null, arrived: null }, ...extra }) as Parameters<typeof pickupPapersText>[0];

  it("is asked by the pick-up run of a groupage consignment that waits for its pick-up", () => {
    expect(pickupRunId({ scope: "LTL", status: "ORDERED", legs })).toBe("run-1");
    expect(pickupRunId({ scope: "LTL", status: "PICKED_UP", legs })).toBeNull();
    expect(pickupRunId({ scope: "LTL", status: "ORDERED", legs: [] })).toBeNull();
    expect(pickupRunId({ scope: "FTL", status: "ORDERED", legs })).toBeNull();
  });

  it("names the papers while the haulier has not confirmed and the run has not left", () => {
    expect(pickupPapersText(run())).toBe("Bravo Trans: Insurance expired");
    expect(pickupPapersText(run({ transportOrder: { confirmedAt: "2026-10-15T08:00:00Z" } as never }))).toBeNull();
    expect(pickupPapersText(run({ stamps: { departed: { at: "2026-10-15T08:00:00Z", by: "Jana" }, arrived: null } as never }))).toBeNull();
    expect(pickupPapersText(run({ status: "CANCELLED" }))).toBeNull();
    expect(pickupPapersText(run({ haulierIssues: [] }))).toBeNull();
    expect(pickupPapersText(null)).toBeNull();
  });
});

describe("consignmentActions", () => {
  it("says who refused the margin and why on the order's buttons, as the server does", () => {
    const refused = { belowFloor: true, marginRefused: true };
    const marginRefusal = { byName: "TEST Manager 1", reason: "Too low", at: "2026-12-21T08:00:00Z", marginCzk: 100 } as ActionInput["marginRefusal"];
    const text = "Margin refused by TEST Manager 1: “Too low” — change the price, or ask again with a note for the manager";
    const a = consignmentActions(consignment("PLANNED", { ...refused, marginRefusal }), trip({ status: "DRAFT" }), false);
    expect([a.printOrder.reason, a.sendOrder.reason]).toEqual([text, text]);
    expect(consignmentActions(consignment("PLANNED", refused), trip({ status: "DRAFT" }), false).sendOrder.reason).toBe(MARGIN_REFUSED_TEXT);
  });

  it("plans a trip only for a booked consignment", () => {
    expect(consignmentActions(consignment("BOOKED"), null, false).planTrip.allowed).toBe(true);
    expect(consignmentActions(consignment("PLANNED"), trip({ status: "DRAFT" }), false).planTrip).toEqual({ allowed: false, reason: "Already on a trip" });
  });

  it("refuses the transport order while the margin is below the floor and not approved", () => {
    const a = consignmentActions(consignment("PLANNED", { belowFloor: true }), trip({ status: "DRAFT" }), false);
    expect(a.sendOrder.allowed).toBe(false);
    expect(a.printOrder.reason).toMatch(/manager must approve/);
    expect(consignmentActions(consignment("PLANNED", { belowFloor: true, marginApproved: true }), trip({ status: "DRAFT" }), false).sendOrder.allowed).toBe(true);
  });

  it("refuses the transport order to a blocked haulier, saying why", () => {
    const a = consignmentActions(consignment("PLANNED"), trip({ haulierStatus: "blocked", haulierIssues: [{ code: "insurance_expired", severity: "block", message: "Insurance expired" }] }), false);
    expect(a.sendOrder.reason).toBe("The haulier is blocked: Insurance expired");
  });

  it("sends a blocked haulier's running order again after a change, as the server does; not one it never confirmed (D25 (c))", () => {
    const blocked = { haulierStatus: "blocked" as const, haulierIssues: [{ code: "blocked" as const, severity: "block" as const, message: "Blocked (quality): late twice" }], orderChanged: { at: "2026-10-15T09:30:00Z", changes: ["unloading place"] } };
    // Picked up, then turned round to the sender.
    expect(consignmentActions(consignment("PICKED_UP"), trip({ ...blocked, status: "IN_TRANSIT" }), false).sendOrder.allowed).toBe(true);
    expect(consignmentActions(consignment("CONFIRMED"), trip({ ...blocked, status: "CONFIRMED", transportOrder: { confirmedAt: "2026-10-15T08:00:00Z" } as never }), false).printOrder.allowed).toBe(true);
    expect(consignmentActions(consignment("ORDERED"), trip(blocked), false).sendOrder.reason).toBe("The haulier is blocked: Blocked (quality): late twice");
    // Confirmed, then our own change of a detail before the pick-up cleared it: the confirmation kept on the copy still counts.
    const kept = trip({ ...blocked, status: "ORDERED", transportOrder: { confirmedAt: null, confirmationKept: true } as never });
    expect(consignmentActions(consignment("ORDERED"), kept, false).sendOrder.allowed).toBe(true);
    expect(consignmentActions(consignment("ORDERED"), kept, false).printOrder.allowed).toBe(true);
    // Papers that ended still stop it.
    const papers = { ...blocked, haulierIssues: [...blocked.haulierIssues, { code: "insurance_expired" as const, severity: "block" as const, message: "Insurance expired" }] };
    expect(consignmentActions(consignment("PICKED_UP"), trip({ ...papers, status: "IN_TRANSIT" }), false).sendOrder.reason).toBe("The haulier is blocked: Insurance expired");
  });

  it("allows the stamps in order", () => {
    expect(consignmentActions(consignment("PLANNED"), trip(), false).pickedUp.reason).toBe("Record the transport order as sent first");
    expect(consignmentActions(consignment("ORDERED"), trip(), false).pickedUp.allowed).toBe(true);
    expect(consignmentActions(consignment("ORDERED"), trip(), false).recordConfirmation.allowed).toBe(true);
    expect(consignmentActions(consignment("CONFIRMED"), trip(), false).recordConfirmation.reason).toBe("Already confirmed");
    expect(consignmentActions(consignment("CONFIRMED"), trip(), false).delivered.reason).toBe("Stamp Picked up first");
    expect(consignmentActions(consignment("PICKED_UP"), trip(), false).delivered.allowed).toBe(true);
    expect(consignmentActions(consignment("PICKED_UP"), trip(), false).sendOrder.reason).toBe("Already picked up");
  });

  it("stamps POD received with a POD document, or by a manager without one", () => {
    expect(consignmentActions(consignment("DELIVERED"), trip(), false).podReceived.reason).toMatch(/Upload the POD first/);
    expect(consignmentActions(consignment("DELIVERED"), trip(), true).podReceived.allowed).toBe(true);
    expect(consignmentActions(consignment("DELIVERED", { permissions: MANAGER }), trip(), false).podReceived.allowed).toBe(true);
  });

  it("lets any user cancel, and nobody after the pick-up (Owl Council 3, D7)", () => {
    expect(consignmentActions(consignment("PLANNED"), trip(), false).cancel.allowed).toBe(true);
    expect(consignmentActions(consignment("PLANNED", { permissions: MANAGER }), trip(), false).cancel.allowed).toBe(true);
    expect(consignmentActions(consignment("PLANNED"), trip(), false)).toMatchObject({ voidStamp: false, voidConfirmation: true });
    expect(consignmentActions(consignment("PICKED_UP", { permissions: MANAGER }), trip(), false).cancel.reason).toMatch(/no longer be cancelled/);
  });

  it("offers the margin approval to a manager when below the floor", () => {
    expect(consignmentActions(consignment("BOOKED", { belowFloor: true }), null, false).approveMargin.reason).toMatch(/Only a manager/);
    expect(consignmentActions(consignment("BOOKED", { belowFloor: true, permissions: MANAGER }), null, false).approveMargin.allowed).toBe(true);
    // A refused margin can still be approved (Owl Council 4, F7).
    expect(consignmentActions(consignment("BOOKED", { belowFloor: true, marginRefused: true, permissions: MANAGER }), null, false).approveMargin.allowed).toBe(true);
    expect(consignmentActions(consignment("BOOKED", { permissions: MANAGER }), null, false).approveMargin.reason).toMatch(/above the floor/);
  });

  it("never offers a manager the approval of their own margin (M2 · R6)", () => {
    const own = { ...MANAGER, canApproveMargin: false, ownMargin: true };
    expect(consignmentActions(consignment("BOOKED", { belowFloor: true, permissions: own }), null, false).approveMargin.reason).toBe(OWN_MARGIN_TEXT);
  });

  it("limits editing after the pick-up and stops it on a cancelled consignment", () => {
    expect(consignmentActions(consignment("PICKED_UP"), trip(), false).editLimited).toBe(true);
    expect(consignmentActions(consignment("CANCELLED"), null, false).edit.allowed).toBe(false);
    expect(consignmentActions(consignment("CANCELLED", { permissions: MANAGER }), null, false).voidStamp).toBe(false);
  });
});

describe("Test Council fix step 3", () => {
  it("a sent order that changed offers neither Record confirmation nor Picked up until it is sent again (S10-01)", () => {
    const changed = { ...trip(), orderChanged: { changes: ["load"], at: "2026-11-27T10:00:00Z" } };
    const a = consignmentActions(consignment("ORDERED"), changed, false);
    expect(a.recordConfirmation).toEqual({ allowed: false, reason: ORDER_CHANGED_TEXT });
    expect(a.pickedUp).toEqual({ allowed: false, reason: ORDER_CHANGED_TEXT });
    // Recording it as sent again stays open: that is the way out.
    expect(a.sendOrder.allowed).toBe(true);
    const sentAgain = consignmentActions(consignment("ORDERED"), { ...trip(), orderChanged: null }, false);
    expect(sentAgain.recordConfirmation.allowed && sentAgain.pickedUp.allowed).toBe(true);
  });

  it("finds the haulier's sanctions hit among the reasons, never the customer's (S10-Q1)", () => {
    expect(haulierHitText(["Pick-up today and no trip", "Bravo Trans: its sanctions screening found a possible match"])).toBe("Bravo Trans: its sanctions screening found a possible match");
    expect(haulierHitText(["Customer: its sanctions screening found a match", "Bravo Trans: not screened against the sanctions lists"])).toBeNull();
  });
});

describe("the haulier's papers at its confirmation (Owl Council 4, K2)", () => {
  const of = (...issues: { code: string; severity: string; message: string }[]) => paperStopsText({ haulierName: "Bravo Trans", haulierIssues: issues });
  it("says what ended; not a warning, a block or a sanctions hit, which have their own way", () => {
    expect(of({ code: "insurance_expired", severity: "block", message: "Insurance expired" }, { code: "vat_unreliable", severity: "block", message: "Unreliable" })).toBe("Bravo Trans: Insurance expired; Unreliable");
    expect(of({ code: "insurance_expiring", severity: "warn", message: "Ends soon" }, { code: "blocked", severity: "block", message: "Blocked" }, { code: "screening_match", severity: "block", message: "Match" })).toBeNull();
  });
});

describe("cancelling a trip or swapping its haulier (Owl Council 3, D7)", () => {
  it("is open to any user until the pick-up (an LTL trip: until the truck leaves)", () => {
    expect(tripCancelState({ status: "ORDERED", kind: "FTL" }).allowed).toBe(true);
    expect(tripCancelState({ status: "CONFIRMED", kind: "FTL" }).allowed).toBe(true);
    expect(tripCancelState({ status: "IN_TRANSIT", kind: "FTL" }).reason).toMatch(/Picked up/);
    expect(tripCancelState({ status: "IN_TRANSIT", kind: "PICKUP_RUN" }).reason).toMatch(/truck has left/);
    expect(tripCancelState({ status: "CANCELLED", kind: "FTL" }).reason).toBe("Already cancelled");
  });

  it("starts with the haulier's cause when it turned the transport order down", () => {
    expect(defaultCancelCause({ transportOrder: { rejectedAt: "2026-11-27T08:00:00Z" } as never })).toBe("HAULIER");
    expect(defaultCancelCause({ transportOrder: null })).toBeNull();
  });
});

describe("nextStep", () => {
  it("names the one primary action of a status", () => {
    expect(nextStep({ status: "BOOKED" })).toBe("planTrip");
    expect(nextStep({ status: "PLANNED" })).toBe("sendOrder");
    expect(nextStep({ status: "DELIVERED" })).toBe("podReceived");
    expect(nextStep({ status: "READY_TO_BILL" })).toBeNull();
  });
});

describe("texts", () => {
  it("summarises what needs attention", () => {
    expect(attentionSummary([])).toBeNull();
    expect(attentionSummary(["Pick-up today and no trip", "No POD"])).toEqual({ first: "Pick-up today and no trip", more: 1 });
  });

  it("writes the margin and the route", () => {
    expect(marginText({ marginCzk: null, marginPercent: null })).toBe("—");
    expect(marginText({ marginCzk: 1250, marginPercent: 12.5 })).toMatch(/^1.250 CZK · 12\.5 %$/);
    expect(routeText({ pickupPostcode: "11000", pickupCity: "Praha", deliveryPostcode: "60200", deliveryCity: "Brno" }, formatPsc)).toBe("110 00 Praha → 602 00 Brno");
  });
});

describe("buy: real or estimate", () => {
  it("labels the buy the way the Reports count it", () => {
    const real = { buyCzk: 13337.5, buyReal: true, buyInvoiceNumbers: ["TEST-PINV-001"] };
    expect([buySource(real), buyLabel(real)]).toEqual(["real", "Buy (real, invoice TEST-PINV-001)"]);
    const partly = { buyCzk: 3700, buyReal: false, buyInvoiceNumbers: ["A", "B"] };
    expect([buySource(partly), buyLabel(partly)]).toEqual(["partly real", "Buy (partly real, invoices A, B)"]);
    const estimate = { buyCzk: 16087.5, buyReal: false, buyInvoiceNumbers: [] };
    expect([buySource(estimate), buyLabel(estimate)]).toEqual(["estimate", "Buy (estimate)"]);
    const none = { buyCzk: null, buyReal: false, buyInvoiceNumbers: [] };
    expect([buySource(none), buyLabel(none)]).toEqual(["", "Buy"]);
  });
});

describe("the Money card's buy and the haulier's foreign price", () => {
  const eur = { total: 1000, currency: "EUR", totalCzk: 25_000 };
  const estimate = (buyCzk: number | null) => ({ buyCzk, buyReal: false, buyInvoiceNumbers: [] });

  it("puts the foreign price beside the buy when the buy is that price as estimated", () => {
    expect(buyShown(estimate(25_000), eur)).toEqual({ buy: `${formatMoney(1000, "EUR")} (${formatMoney(25_000, "CZK")})`, haulierPrice: null });
  });

  it("shows the buy alone, the foreign price on its own line, when the buy is another figure", () => {
    // Accepted claims taken off, or a cancelled truck's charge on top: not the trip's price.
    expect(buyShown(estimate(28_875), eur)).toEqual({ buy: formatMoney(28_875, "CZK"), haulierPrice: formatMoney(1000, "EUR") });
    expect(buyShown(estimate(24_000), eur)).toEqual({ buy: formatMoney(24_000, "CZK"), haulierPrice: formatMoney(1000, "EUR") });
    // The real cost of an approved invoice, even at the same amount.
    expect(buyShown({ buyCzk: 25_000, buyReal: true, buyInvoiceNumbers: ["FV 1"] }, eur)).toEqual({ buy: formatMoney(25_000, "CZK"), haulierPrice: formatMoney(1000, "EUR") });
  });

  it("shows the buy alone for a CZK price or no trip, and nothing without a buy", () => {
    expect(buyShown(estimate(9_000), { total: 9_000, currency: "CZK", totalCzk: 9_000 })).toEqual({ buy: formatMoney(9_000, "CZK"), haulierPrice: null });
    expect(buyShown(estimate(9_000), null)).toEqual({ buy: formatMoney(9_000, "CZK"), haulierPrice: null });
    expect(buyShown(estimate(null), eur)).toEqual({ buy: null, haulierPrice: null });
  });
});

describe("stampTimeProblem", () => {
  const now = new Date("2026-10-15T12:00:00Z");
  const booked = "2026-10-01T08:00:00.000Z";
  it("allows now and up to 7 days back, never the future", () => {
    expect(stampTimeProblem(null, booked, now)).toBeNull();
    expect(stampTimeProblem("2026-10-10T12:00:00Z", booked, now)).toBeNull();
    expect(stampTimeProblem("2026-10-07T12:00:00Z", booked, now)).toBe("At most 7 days back");
    expect(stampTimeProblem("2026-10-15T14:00:00Z", booked, now)).toBe("The time cannot be in the future");
    expect(stampTimeProblem("nonsense", booked, now)).toBe("Not a valid time");
  });

  it("is not before the minute the consignment was booked (Council Outlay 16, D32)", () => {
    const late = "2026-10-14T08:30:40.000Z";
    expect(stampTimeProblem("2026-10-14T08:29:00Z", late, now)).toBe("Not before it was booked (14.10.2026 10:30)");
    expect(stampTimeProblem("2026-10-14T08:30:00Z", late, now)).toBeNull();
    expect(stampTimeProblem(null, late, now)).toBeNull();
  });
});

describe("LTL consignments", () => {
  const ltl = (status: ConsignmentStatus, extra: Partial<ActionInput> = {}): ActionInput => ({ ...consignment(status), scope: "LTL", selfDelivered: false, ...extra });

  it("are planned on the Planning tab and ordered per trip", () => {
    const a = consignmentActions(ltl("BOOKED"), null, false);
    expect(a.planTrip).toEqual({ allowed: false, reason: "LTL legs are planned on the Planning tab" });
    expect(a.sendOrder.allowed).toBe(false);
    expect(a.recordConfirmation.allowed).toBe(false);
  });

  it("stamp picked up after the order, delivered after the warehouse gate-out", () => {
    expect(consignmentActions(ltl("ORDERED"), null, false).pickedUp.allowed).toBe(true);
    expect(consignmentActions(ltl("ORDERED", { selfDelivered: true }), null, false).pickedUp.reason).toBe("The customer brings the goods to our warehouse");
    expect(consignmentActions(ltl("AT_HUB"), null, false).delivered.reason).toBe("Waits for the goods to leave our warehouse: the gate-out, or the delivery run's departure");
    expect(consignmentActions(ltl("OUT_FOR_DELIVERY"), null, false).delivered.allowed).toBe(true);
    expect(consignmentActions(ltl("ON_LINEHAUL"), null, false).delivered.allowed).toBe(true);
    expect(consignmentActions(ltl("AT_HUB", { permissions: MANAGER }), null, false).cancel.reason).toMatch(/At our warehouse/);
  });

  it("have their own next step and no confirmed stamp", () => {
    expect(nextStep({ status: "BOOKED", scope: "LTL" })).toBeNull();
    expect(nextStep({ status: "ORDERED", scope: "LTL" })).toBe("pickedUp");
    expect(nextStep({ status: "OUT_FOR_DELIVERY", scope: "LTL" })).toBe("delivered");
    expect(stampKindsFor("LTL")).toEqual(["pickedUp", "delivered", "podReceived"]);
    expect(stampKindsFor("FTL")).toHaveLength(4);
  });

  it("show the warehouse in the lifecycle, the line haul only when there is one", () => {
    const base = { createdAt: "2026-10-14T08:00:00Z", stamps: NO_STAMPS, tripId: null, podReceivedAt: null, scope: "LTL" as const };
    const l = consignmentLifecycle({ ...base, status: "AT_HUB", gateInAt: "2026-10-15T07:00:00Z", legs: [] });
    expect(l.steps.map((s) => s.stage)).toEqual(["BOOKED", "PLANNED", "ORDERED", "PICKED_UP", "AT_HUB", "OUT_FOR_DELIVERY", "DELIVERED", "POD_RECEIVED", "READY_TO_BILL"]);
    expect(l.steps.map((s) => s.done)).toEqual([true, true, true, true, true, false, false, false, false]);
    expect(l.at).toBe("2026-10-15T07:00:00Z");
    const withLinehaul = consignmentLifecycle({ ...base, status: "BOOKED", legs: [{ kind: "LINEHAUL" } as ConsignmentDetail["legs"][number]] });
    expect(withLinehaul.steps.map((s) => s.stage)).toContain("ON_LINEHAUL");
  });
});

describe("worklist tiles and chips", () => {
  it("name what they count: no tile of the Consignments tab reads as one of the Trips tab's (Council Outlay 16, F11)", () => {
    const trips = new Set(TRIP_TILES.map((t) => t.label));
    expect(CONSIGNMENT_TILES.filter((t) => trips.has(t.label))).toEqual([]);
  });

  it("open exactly the server view a tile counts: Open FTL without haulier is the openFtl view, not every booked one", () => {
    expect(CONSIGNMENT_TILES.map((t) => [t.id, t.view])).toEqual([
      ["openFtlWithoutHaulier", "openFtl"],
      ["pickupPassed", "pickupPassed"],
      ["notConfirmed", "notConfirmed"],
      ["pickupToday", "pickupToday"],
      ["pickupNext", "pickupNext"],
      ["late", "late"],
    ]);
    // By working day, as Shipments → Managers (Owl Council 3, R3); Delivery today stays a chip and keeps the late ones.
    expect(consignmentViewOf("pickupNext")).toBe("pickupNext");
    expect(consignmentViewOf("deliveryToday")).toBe("deliveryToday");
    expect(consignmentViewOf("openFtl")).toBe("openFtl");
    expect(consignmentViewOf("attention")).toBe("attention");
    expect(consignmentViewOf("BOOKED")).toBeNull();
    expect(CONSIGNMENT_CHIPS.map((c) => c.id)).not.toContain("openFtl");
    // The "Pick-up date passed" tile opens its own view (mock council R23).
    expect(consignmentViewOf("pickupPassed")).toBe("pickupPassed");
    expect(CONSIGNMENT_CHIPS.map((c) => c.id)).not.toContain("pickupPassed");
  });

  it("say what a tile of Trucking → Managers narrowed the list to, where no chip or tile shows it", () => {
    const none = { view: null, status: null, scope: null };
    expect(narrowedText(none, 2)).toBeNull();
    expect(narrowedText({ ...none, view: "pickupToday" }, 2)).toBeNull();
    expect(narrowedText({ ...none, view: "pickupToday", scope: "FTL" }, 2)).toBe("FTL consignments");
    expect(narrowedText({ ...none, view: consignmentViewOf("onRoad"), scope: "LTL" }, 2)).toBe("LTL consignments, on the road");
    expect(narrowedText({ ...none, status: "BOOKED" }, 2)).toMatch(/^consignments, with status /);
  });

  it("say how far ahead the ADR and Express views look by the server's number, never one of their own", () => {
    const none = { view: null, status: null, scope: null };
    expect(narrowedText({ ...none, view: consignmentViewOf("adrSoon") }, 2)).toBe("consignments, with dangerous goods (ADR), picking up by 2 working days ahead");
    expect(narrowedText({ ...none, view: consignmentViewOf("expressSoon"), scope: "FTL" }, 3)).toBe("FTL consignments, Express, picking up by 3 working days ahead");
    expect(narrowedText({ ...none, view: consignmentViewOf("expressSoon") }, 1)).toBe("consignments, Express, picking up by 1 working day ahead");
    // Before the list's answer is in.
    expect(narrowedText({ ...none, view: consignmentViewOf("adrSoon") }, null)).toBe("consignments, with dangerous goods (ADR), picking up soon");
  });

  it("count a confirmation kept on the order's copy as the haulier's confirmation, as the server does (re-review 2 of system-29)", () => {
    expect([orderConfirmed({ confirmedAt: "2026-10-15T08:00:00Z" }), orderConfirmed({ confirmedAt: null, confirmationKept: true })]).toEqual([true, true]);
    expect([orderConfirmed({ confirmedAt: null, confirmationKept: false }), orderConfirmed(null), orderConfirmed(undefined)]).toEqual([false, false, false]);
  });

  it("say when the public holidays at the stops abroad were not read, and nothing while they were or before the answer", () => {
    expect(stopDaysUnreadText(false)).toMatch(/^The public holidays at the stops abroad could not be read just now: a pick-up or delivery on one is not flagged here/);
    expect([stopDaysUnreadText(true), stopDaysUnreadText(null), stopDaysUnreadText(undefined)]).toEqual([null, null, null]);
  });

  it("link to one job's consignments", () => {
    expect(jobConsignmentsHref("0000-d1")).toBe("/trucking?job=0000-d1");
  });
});

describe("margin state", () => {
  it("says in words whether a margin below the floor needs approval or is approved, not by colour alone", () => {
    expect(marginState({ belowFloor: false, marginApproved: false, marginRefused: false })).toBeNull();
    expect(marginState({ belowFloor: true, marginApproved: false, marginRefused: false })).toMatchObject({ label: "Needs approval", tone: "r" });
    expect(marginState({ belowFloor: true, marginApproved: true, marginRefused: false })).toMatchObject({ label: "Approved", tone: "a" });
    expect(marginState({ belowFloor: true, marginApproved: false, marginRefused: true })).toMatchObject({ label: "Refused", tone: "r" });
  });
});

describe("recorded-as-sent wording", () => {
  it("says the transport order is recorded as sent, never sent", () => {
    expect(CONSIGNMENT_STATUS_CHIP.ORDERED.hint).toMatch(/recorded as sent/);
    expect(TRIP_STATUS_CHIP.ORDERED.hint).toMatch(/recorded as sent/);
    expect(Object.values(CONSIGNMENT_STATUS_CHIP).map((c) => c.hint).join(" ")).not.toMatch(/order sent|Loaded/);
  });
});


describe("load in a line", () => {
  it("formats the numbers instead of printing them raw", () => {
    expect(loadText({ palletPlaces: 12, weightKg: 1250.5, adr: true })).toBe("12 pallet places · 1,250.5 kg · ADR");
    expect(loadText({ palletPlaces: 1, weightKg: 800, adr: false })).toBe("1 pallet place · 800 kg");
  });
});

describe("notices", () => {
  it("are left out of the other Needs-attention reasons (they are listed on their own, with Clear)", () => {
    const notice = { key: "diff:1", code: "PRICE_CHANGE_AFTER_INVOICE" as const, text: "Price changed after the invoice: +500.00 CZK billed as a difference", at: "2026-10-16T08:00:00Z" };
    expect(reasonsBesideNotices({ needsAttention: [notice.text, "POD missing"], notices: [notice] })).toEqual(["POD missing"]);
    expect(reasonsBesideNotices({ needsAttention: ["POD missing"], notices: [] })).toEqual(["POD missing"]);
  });
});

describe("the Consignments list with none to show", () => {
  it("tells a search with no hits from a filter with none and from an empty worklist", () => {
    expect(consignmentsEmptyText({ filtered: false, search: "TCZ2026" })).toBe("No consignment matches this search.");
    expect(consignmentsEmptyText({ filtered: true, search: "TCZ2026" })).toBe("No consignment matches this search.");
    expect(consignmentsEmptyText({ filtered: true, search: "" })).toBe("No consignments match this filter.");
    expect(consignmentsEmptyText({ filtered: false, search: "" })).toMatch(/^No consignments yet/);
  });
});

describe("sending the order again after Return to sender (mock-test run system-28)", () => {
  const changed = { ...trip({ status: "IN_TRANSIT" }), orderChanged: { changes: ["delivery"], at: "2026-12-14T10:00:00Z" } };

  it("offers Record as sent again on a picked-up consignment whose order changed", () => {
    expect(consignmentActions(consignment("PICKED_UP"), changed, false).sendOrder).toEqual({ allowed: true, reason: "" });
  });

  it("still refuses it after the pick-up when nothing changed, and once delivered", () => {
    expect(consignmentActions(consignment("PICKED_UP"), trip({ status: "IN_TRANSIT" }), false).sendOrder.reason).toBe("Already picked up");
    expect(consignmentActions(consignment("DELIVERED"), changed, false).sendOrder.reason).toBe("Already delivered");
  });
});
