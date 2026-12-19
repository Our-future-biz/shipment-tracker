import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import type { PromiseChange } from "../interfaces/interfaces";
import { consignmentSignals, type ConsignmentSignalKind, type RunFacts, type SignalFacts } from "../lib/consignmentSignals";
import { adrStops, onwardMissing, runsOf, waitingStops } from "../lib/signalFacts";
import type { TruckingConsignmentRecord, TruckingLegRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";

// The signals Council Outlay 16 added (step 3: D9-D13, D23). Wed 18 Nov 2026, 15:30 Prague unless a test says
// otherwise; Tue 17 Nov is a public holiday.

const at = (ymd: string, time = "10:00") => new Date(`${ymd}T${time}:00+01:00`);
const AFTERNOON = at("2026-11-18", "15:30");
const facts = (over: Partial<SignalFacts> = {}): SignalFacts =>
  ({ status: "PICKED_UP", scope: "FTL", pickupDate: "2026-11-18", promisedDate: "2026-11-25", cancelledAt: null, confirmedAt: at("2026-11-13"), pickedUpAt: at("2026-11-18", "08:00"), deliveredAt: null, podReceivedAt: null, readyToBillAt: null, orderSentAt: at("2026-11-13"), tripRejectedAt: null, ...over }) as SignalFacts;
const before = (over: Partial<SignalFacts> = {}) => facts({ status: "PLANNED", pickedUpAt: null, confirmedAt: null, orderSentAt: null, pickupDate: "2026-11-19", ...over });
/** "urgent" / "attention" with the words, or undefined when it is not said. */
const said = (kind: ConsignmentSignalKind, c: SignalFacts, now = AFTERNOON, holidays: string[] = []) => {
  const today = new Date(now.getTime() + 3_600_000).toISOString().slice(0, 10);
  const s = consignmentSignals(c, { today, now, holidays }).find((x) => x.kind === kind);
  return s && `${s.urgent ? "urgent" : "attention"}: ${s.text}`;
};

describe("a delivery promised today and not stamped (D9)", () => {
  const today = facts({ promisedDate: "2026-11-18" });
  it("needs attention from 15:00, not before, and is the late signal's the next day", () => {
    expect(said("delivery_unstamped", today, at("2026-11-18", "14:59"))).toBeUndefined();
    expect(said("delivery_unstamped", today, at("2026-11-18", "15:00"))).toBe("attention: Promised today and no delivery stamped by 15:00");
    expect(said("delivery_unstamped", today, at("2026-11-19", "15:30"))).toBeUndefined();
    expect(said("late", today, at("2026-11-19", "15:30"))).toMatch(/^urgent/);
  });
  it("is not said when it is known to be late or failed, is delivered, or is not picked up", () => {
    expect(said("delivery_unstamped", { ...today, promisedTime: "10:00" })).toBeUndefined();
    expect(said("delivery_unstamped", { ...today, exceptions: [{ kind: "FAILED_DELIVERY", failedReason: "ABSENT", decision: "PENDING", description: "", waitingMinutes: null, createdAt: AFTERNOON, decidedAt: null, closedAt: null }] })).toBeUndefined();
    expect(said("delivery_unstamped", { ...today, deliveredAt: AFTERNOON })).toBeUndefined();
    expect(said("delivery_unstamped", { ...today, pickedUpAt: null })).toBeUndefined();
  });
});

describe("a delivery notice not made (D10)", () => {
  const due = (promisedDate: string | null, over: Partial<SignalFacts> = {}) => said("notice_due", facts({ noticePending: true, promisedDate, ...over }));
  it("needs attention the working day before and is urgent on the day", () => {
    expect(due("2026-11-20")).toBeUndefined();
    expect(due("2026-11-19")).toBe("attention: Delivery notice not made — delivery on Thu 19.11.");
    expect(due("2026-11-18")).toBe("urgent: Delivery notice not made — delivery today");
    expect(due("2026-11-16")).toBe("urgent: Delivery notice not made — delivery was promised Mon 16.11.");
  });
  it("on a Friday looks to Monday, over the company's own day off too", () => {
    const monday = facts({ noticePending: true, promisedDate: "2026-11-23" });
    expect(said("notice_due", monday, at("2026-11-20"))).toMatch(/^attention/);
    expect(said("notice_due", monday, at("2026-11-19"))).toBeUndefined();
    expect(said("notice_due", monday, at("2026-11-19"), ["2026-11-20"])).toMatch(/^attention/);
  });
  it("is not said once made, delivered, or with no promised day", () => {
    expect(due("2026-11-18", { noticePending: false })).toBeUndefined();
    expect(due("2026-11-18", { deliveredAt: AFTERNOON })).toBeUndefined();
    expect(due(null)).toBeUndefined();
  });
});

describe("LTL goods at our warehouse with no onward trip (D11)", () => {
  const hub = (promisedDate: string | null, onward = true) => said("hub_no_onward", facts({ status: "AT_HUB", scope: "LTL", onwardMissing: onward, gateInAt: at("2026-11-18"), promisedDate }));
  it("go by the promised day: two working days ahead attention, up to the next one urgent", () => {
    expect(hub("2026-11-23")).toBeUndefined();
    expect(hub("2026-11-20")).toBe("attention: At our warehouse with no onward trip — promised Fri 20.11.");
    expect(hub("2026-11-19")).toMatch(/^urgent/);
    expect(hub("2026-11-18")).toBe("urgent: At our warehouse with no onward trip — promised today");
    expect(hub("2026-11-19", false)).toBeUndefined();
  });
  it("is what its next leg says: open, and not on a trip or with a partner", () => {
    const c = { id: "c1", scope: "LTL", status: "AT_HUB" } as TruckingConsignmentRecord;
    const legs = (...l: [string, string][]) => l.map(([kind, status], i) => ({ consignmentId: "c1", kind, status, seq: i + 1 }) as TruckingLegRecord);
    expect(onwardMissing(c, legs(["PICKUP", "DONE"], ["DELIVERY", "OPEN"]))).toBe(true);
    expect(onwardMissing(c, legs(["PICKUP", "DONE"], ["DELIVERY", "PLANNED"]))).toBe(false);
    // The line haul is on a trip: the partner's delivery after it can still wait.
    expect(onwardMissing(c, legs(["LINEHAUL", "PLANNED"], ["DELIVERY", "OPEN"]))).toBe(false);
    expect(onwardMissing({ ...c, status: "PICKED_UP" }, legs(["DELIVERY", "OPEN"]))).toBe(false);
  });
});

describe("a POD nobody checked (D12)", () => {
  const pod = (received: string, now = AFTERNOON) =>
    consignmentSignals(facts({ status: "POD_RECEIVED", deliveredAt: at("2026-11-09"), podReceivedAt: at(received), podCheckedAt: null }), { today: "2026-11-18", now, holidays: [] }).find((s) => s.kind === "pod_to_check");
  it("is on the list at once, a manager's after 1 working day, and urgent after 3", () => {
    expect(pod("2026-11-18")).toMatchObject({ urgent: false, early: true });
    // Monday: Tuesday was a holiday, so Wednesday is one working day after.
    expect(pod("2026-11-16")).toMatchObject({ urgent: false });
    expect(pod("2026-11-16")).not.toHaveProperty("early");
    expect(pod("2026-11-13")).toMatchObject({ urgent: false });
    expect(pod("2026-11-12")).toMatchObject({ urgent: true });
  });
});

describe("dangerous goods that cannot go (D13)", () => {
  const c = (over = {}) => ({ status: "PLANNED", cancelledAt: null, load: { adr: true }, ...over }) as TruckingConsignmentRecord;
  const trip = (over = {}) => ({ haulierName: "Bravo", orderSentAt: null, orderChangedAt: null, ...over });
  const none = { adviserNamed: false, haulierCapable: false, documentOnFile: false };
  it("name what the order's own check refuses", () => {
    expect(adrStops(c(), trip(), none)).toEqual(["Bravo is not approved as ADR-capable", "no ADR safety adviser is named in Trucking settings", "the ADR transport document is not uploaded"]);
    expect(adrStops(c(), trip(), { adviserNamed: true, haulierCapable: true, documentOnFile: true })).toEqual([]);
    expect(adrStops(c({ status: "BOOKED" }), null, none)).toEqual(["no ADR safety adviser is named in Trucking settings"]);
  });
  it("ask only for the haulier once the order is out, and for nothing after the pick-up or without ADR", () => {
    const sent = trip({ orderSentAt: at("2026-11-16") });
    expect(adrStops(c({ status: "ORDERED" }), sent, none)).toEqual(["Bravo is not approved as ADR-capable"]);
    expect(adrStops(c({ status: "ORDERED" }), { ...sent, orderChangedAt: at("2026-11-17") }, none)).toHaveLength(3);
    expect(adrStops(c({ status: "PICKED_UP" }), sent, none)).toEqual([]);
    expect(adrStops(c({ load: { adr: false } }), trip(), none)).toEqual([]);
  });
  it("are urgent with the pick-up at most the next working day away, not earlier", () => {
    expect(said("adr_stopped", before({ adrStops: ["no adviser"] }))).toBe("urgent: ADR, the goods cannot go: no adviser — pick-up on Thu 19.11.");
    expect(said("adr_stopped", before({ adrStops: ["no adviser"], pickupDate: "2026-11-20" }))).toBeUndefined();
    expect(said("adr_stopped", before({ adrStops: [] }))).toBeUndefined();
  });
});

describe("waiting over the free time with no waiting time recorded (D23)", () => {
  const stop = (from: string | null, to: string | null) => ({ actualArrival: from && at("2026-11-18", from).toISOString(), actualDeparture: to && at("2026-11-18", to).toISOString() });
  const c = (pickup: object, delivery: object, scope = "FTL") => ({ scope, pickup, delivery }) as unknown as TruckingConsignmentRecord;
  const free = { ftlMinutes: 120, ltlMinutes: 30 };
  it("is worked out from the stop times and the free minutes of FTL and LTL", () => {
    expect(waitingStops(c(stop("08:00", "11:10"), stop("13:00", "15:00")), free)).toEqual([{ place: "pick-up", minutes: 190, over: 70 }]);
    expect(waitingStops(c(stop("08:00", "09:00"), stop(null, null), "LTL"), free)).toEqual([{ place: "pick-up", minutes: 60, over: 30 }]);
    expect(waitingStops(c(stop("08:00", null), stop(null, null)), free)).toEqual([]);
  });
  it("is said until as many waiting times are recorded as stops waited at", () => {
    const pickup = { place: "pick-up" as const, minutes: 190, over: 70 };
    const delivery = { place: "delivery" as const, minutes: 180, over: 60 };
    expect(said("waiting_uncharged", facts({ waiting: { stops: [pickup], recorded: 0 } }))).toBe("attention: The truck waited 3 h 10 min at the pick-up (1 h 10 min over the free time): no waiting time recorded");
    expect(said("waiting_uncharged", facts({ waiting: { stops: [pickup], recorded: 1 } }))).toBeUndefined();
    expect(said("waiting_uncharged", facts({ waiting: { stops: [pickup, delivery], recorded: 1 } }))).toMatch(/ and 3 h at the delivery \(1 h over the free time\): only 1 waiting time recorded$/);
    expect(said("waiting_uncharged", facts({ waiting: { stops: [pickup], recorded: 0 }, readyToBillAt: AFTERNOON }))).toBeUndefined();
  });
});

describe("the rest of step 3", () => {
  it("goods on the way two working days with no promised day can never turn late", () => {
    // Friday to Wednesday over the holiday: two working days. Monday: one.
    expect(said("no_promise", facts({ promisedDate: null, pickedUpAt: at("2026-11-13") }))).toMatch(/^attention/);
    expect(said("no_promise", facts({ promisedDate: null, pickedUpAt: at("2026-11-16") }))).toBeUndefined();
    expect(said("no_promise", facts({ promisedDate: null, pickedUpAt: null, gateInAt: at("2026-11-13") }))).toMatch(/^attention/);
    expect(said("no_promise", facts({ pickedUpAt: at("2026-11-13") }))).toBeUndefined();
  });
  it("the service level that gives the day is asked for while it still can be, with the pick-up at most the next working day away", () => {
    expect(said("no_promise", before({ promisedDate: null, serviceLevel: null }))).toBe("attention: No promised delivery day: choose a service level before the pick-up, or it can never turn late");
    expect(said("no_promise", before({ promisedDate: null, serviceLevel: null, pickupDate: "2026-11-20" }))).toBeUndefined();
    expect(said("no_promise", before({ promisedDate: null, serviceLevel: "EXP_FIXED" }))).toBeUndefined();
    expect(said("no_promise", before({ serviceLevel: null }))).toBeUndefined();
  });
  it("a moved promise nobody told the customer of is urgent from the next working day, by the oldest untold move", () => {
    const move = (day: string, toldAt: string | null = null): PromiseChange => ({ at: at(day).toISOString(), by: "Jana", from: "2026-11-24", fromTime: null, to: "2026-11-25", toTime: null, reason: "breakdown", toldAt, toldBy: null });
    expect(said("promise_untold", facts({ promiseChanges: [move("2026-11-18")] }))).toMatch(/^attention/);
    expect(said("promise_untold", facts({ promiseChanges: [move("2026-11-16"), move("2026-11-18")] }))).toMatch(/^urgent/);
    expect(said("promise_untold", facts({ promiseChanges: [move("2026-11-16", "2026-11-16T12:00:00Z"), move("2026-11-18")] }))).toMatch(/^attention/);
    expect(said("promise_untold", facts({ promiseChanges: [move("2026-11-16")], deliveredAt: AFTERNOON }))).toMatch(/^attention/);
  });
  it("a day the customer moved is confirmed to them, never urgent; with a move of ours too they are told (Owl Council 4, m11)", () => {
    const move = (cause: "CUSTOMER" | "US"): PromiseChange => ({ at: at("2026-11-13").toISOString(), by: "Jana", from: "2026-11-24", fromTime: null, to: "2026-11-25", toTime: null, reason: "asked", toldAt: null, toldBy: null, cause });
    expect(said("promise_untold", facts({ promiseChanges: [move("CUSTOMER")] }))).toMatch(/^attention.*: confirm the new day to the customer$/);
    expect(said("promise_untold", facts({ promiseChanges: [move("US"), move("CUSTOMER")] }))).toMatch(/^urgent.*: tell the customer$/);
  });
  it("an Express pick-up of the next working day not confirmed is urgent from 12:00; another from 14:00", () => {
    const ordered = (serviceLevel: string) => before({ status: "ORDERED", orderSentAt: at("2026-11-16"), serviceLevel });
    expect(said("haulier_not_confirmed", ordered("EXP_1000"), at("2026-11-18", "11:59"))).toBeUndefined();
    expect(said("haulier_not_confirmed", ordered("EXP_1000"), at("2026-11-18", "12:00"))).toMatch(/^urgent: .* — pick-up on Thu 19\.11\.$/);
    expect(said("haulier_not_confirmed", ordered("D1"), at("2026-11-18", "12:00"))).toBeUndefined();
    expect(said("haulier_not_confirmed", ordered("D1"), at("2026-11-18", "14:00"))).toMatch(/^urgent/);
  });
  it("a job's cargo claim is said in Shipments' words, until the consignment is ready to bill", () => {
    const jobClaims = [{ text: "Cargo claim: notify the haulier today", urgent: true }];
    expect(said("job_claim", facts({ jobClaims }))).toBe("urgent: Cargo claim: notify the haulier today");
    expect(said("job_claim", facts({ jobClaims, readyToBillAt: AFTERNOON }))).toBeUndefined();
  });
});

// Owl Council 4, step 2: groupage is judged as a full truck is.
describe("the runs of an LTL consignment (F1)", () => {
  const run = (over: Partial<RunFacts> = {}): RunFacts => ({ ref: "LCZ1", kind: "PICKUP_RUN", day: "2026-11-19", createdAt: at("2026-11-13"), orderSentAt: at("2026-11-16"), confirmedAt: null, rejectedAt: null, truckMissing: false, departedAt: null, arrivedAt: null, ...over });
  const ltl = (r: RunFacts[], over: Partial<SignalFacts> = {}) => before({ scope: "LTL", status: "ORDERED", runs: r, ...over });
  const morning = at("2026-11-18", "13:59");

  it("not confirmed is urgent from 14:00 the working day before, and names the run", () => {
    expect(said("haulier_not_confirmed", ltl([run()]), morning)).toBeUndefined();
    expect(said("haulier_not_confirmed", ltl([run()]), at("2026-11-18", "14:00"))).toBe("urgent: Pick-up run LCZ1, Thu 19.11.: not confirmed by the haulier");
    expect(said("haulier_not_confirmed", ltl([run({ rejectedAt: at("2026-11-17"), day: "2026-11-25" })], { pickupDate: "2026-11-25" }), morning)).toBe("urgent: Pick-up run LCZ1, Wed 25.11.: the haulier rejected the transport order");
    // The pick-up day passed: said once, as not picked up.
    const passed = ltl([run({ day: "2026-11-16" })], { pickupDate: "2026-11-16" });
    expect(said("haulier_not_confirmed", passed)).toBeUndefined();
    expect(said("not_picked_up", passed)).toMatch(/^urgent/);
  });

  it("an order not sent and a truck not given are said of the run, the delivery run of goods still being collected too", () => {
    const draft = run({ orderSentAt: null });
    expect(said("order_not_sent", ltl([draft], { status: "PLANNED" }), morning)).toBe("attention: Pick-up run LCZ1, Thu 19.11.: the transport order is not sent");
    expect(said("order_not_sent", ltl([draft], { status: "PLANNED" }))).toMatch(/^urgent/);
    // Booked with its pick-up on a draft run: it has a trip.
    const booked = ltl([draft], { status: "BOOKED" });
    expect([said("no_haulier", booked), said("order_not_sent", booked)]).toEqual([undefined, expect.stringContaining("Pick-up run LCZ1")]);
    expect(said("no_haulier", ltl([run({ kind: "DELIVERY_RUN" })], { status: "BOOKED" }))).toBe("urgent: Pick-up on Thu 19.11. and no trip");
    // Planned after the agreed day: judged by the day the customer waits.
    expect(said("order_not_sent", ltl([run({ orderSentAt: null, day: "2026-11-24" })], { status: "BOOKED" }))).toBe("urgent: Pick-up run LCZ1, Tue 24.11. for a pick-up on Thu 19.11.: the transport order is not sent");
    expect(said("truck_missing", ltl([run({ confirmedAt: at("2026-11-17"), truckMissing: true })]))).toMatch(/^attention: Pick-up run LCZ1, Thu 19\.11\.: confirmed without the truck/);
    expect(said("haulier_not_confirmed", facts({ scope: "LTL", runs: [run({ kind: "DELIVERY_RUN" })] }))).toMatch(/^urgent: Delivery run LCZ1/);
    expect(said("haulier_not_confirmed", facts({ scope: "LTL", runs: [run({ kind: "DELIVERY_RUN", departedAt: AFTERNOON })] }))).toBeUndefined();
  });

  it("are the live trips of the legs still to be done", () => {
    const leg = (kind: string, status: string, tripId: string | null, seq: number) => ({ consignmentId: "c1", kind, status, tripId, seq }) as TruckingLegRecord;
    const trip = (ref: string, kind: string, over = {}) => ({ ref, kind, plannedPickupDate: "2026-11-19", tractorPlate: "1A", driverName: "", cancelledAt: null, ...over }) as TruckingTripRecord;
    const tripOf = new Map([["p", trip("P", "PICKUP_RUN")], ["l", trip("L", "LINEHAUL", { cancelledAt: AFTERNOON })], ["d", trip("D", "DELIVERY_RUN")]]);
    const legs = [leg("PICKUP", "DONE", "p", 1), leg("LINEHAUL", "PLANNED", "l", 2), leg("DELIVERY", "PLANNED", "d", 3)];
    expect(runsOf({ id: "c1", scope: "LTL" }, legs, tripOf)).toMatchObject([{ ref: "D", kind: "DELIVERY_RUN", day: "2026-11-19", truckMissing: true }]);
    expect(runsOf({ id: "c1", scope: "FTL" }, legs, tripOf)).toEqual([]);
  });

  it("goods the customer brings have no truck of ours to miss", () => {
    const own = (pickupDate: string) => before({ scope: "LTL", status: "BOOKED", selfDelivered: true, pickupDate });
    expect(said("no_haulier", own("2026-11-18"))).toBeUndefined();
    expect(said("not_picked_up", own("2026-11-18"))).toBeUndefined();
    expect(said("order_not_sent", { ...own("2026-11-18"), status: "PLANNED" })).toBeUndefined();
    expect(said("not_picked_up", own("2026-11-16"))).toMatch(/^urgent: The customer was to bring the goods/);
  });

  it("a run on its way is not a no-show at noon: it stamps its pick-ups when it arrives", () => {
    const today = (r: RunFacts, over = {}) => ltl([r], { pickupDate: "2026-11-18", ...over });
    const gone = run({ day: "2026-11-18", confirmedAt: at("2026-11-17"), departedAt: at("2026-11-18", "07:00") });
    expect(said("no_show", today(gone))).toBeUndefined();
    expect(said("no_show", today(gone), at("2026-11-18", "16:00"))).toBe("urgent: No pick-up stamped by 16:00 today");
    expect(said("no_show", today({ ...gone, departedAt: null }))).toBe("urgent: No pick-up stamped by 12:00 today");
    expect(said("no_show", today(gone, { pickupTime: "09:00" }))).toBe("urgent: No pick-up stamped by 11:00 today");
  });

  it("arrived with no gate-in: said 2 hours after, urgent the next working day, never once gated in (F3)", () => {
    const left = (time: Date, gateInAt: Date | null = null) => said("not_gated_in", facts({ scope: "LTL", gateInAt, runs: [run({ departedAt: at("2026-11-16", "07:00"), arrivedAt: time })] }));
    expect(left(at("2026-11-18", "13:31"))).toBeUndefined();
    expect(left(at("2026-11-18", "13:30"))).toMatch(/^attention: Pick-up run LCZ1 arrived at 13:30 and the goods have no gate-in/);
    // Monday: Tuesday was a holiday.
    expect(left(at("2026-11-16", "15:00"))).toMatch(/^urgent: Pick-up run LCZ1 arrived Mon 16\.11\. at 15:00/);
    expect(left(at("2026-11-16", "15:00"), AFTERNOON)).toBeUndefined();
  });
});

describe("an onward run that gets there after the promised day (F2)", () => {
  const late = (kind: RunFacts["kind"], day: string, over: Partial<SignalFacts> = {}, departedAt: Date | null = null) =>
    said("planned_late", facts({ scope: "LTL", status: "AT_HUB", gateInAt: at("2026-11-18"), promisedDate: "2026-11-20", promisedFinal: true, runs: [{ ref: "LCZ2", kind, day, createdAt: AFTERNOON, orderSentAt: AFTERNOON, confirmedAt: AFTERNOON, rejectedAt: null, truckMissing: false, departedAt, arrivedAt: null }], ...over }));
  it("is urgent once the promise is final, attention while it is an estimate", () => {
    expect(late("DELIVERY_RUN", "2026-11-20")).toBeUndefined();
    expect(late("DELIVERY_RUN", "2026-11-23")).toBe("urgent: Delivery run LCZ2 gets there Mon 23.11. at the earliest, promised Fri 20.11.: plan a faster trip or move the promised day");
    expect(late("LINEHAUL", "2026-11-19")).toBeUndefined();
    expect(late("LINEHAUL", "2026-11-20")).toMatch(/^urgent: Line haul LCZ2 gets there Mon 23\.11\./);
    expect(late("DELIVERY_RUN", "2026-11-23", { promisedFinal: false })).toMatch(/^attention: .*estimated for/);
  });
  it("goes with a moved promise, and is the late signal's once the day has passed", () => {
    expect(late("DELIVERY_RUN", "2026-11-23", { promisedDate: "2026-11-23" })).toBeUndefined();
    expect(late("DELIVERY_RUN", "2026-11-23", { promisedDate: "2026-11-16" })).toBeUndefined();
    // Already on the road: only the day can still move.
    expect(late("LINEHAUL", "2026-11-18", { promisedDate: "2026-11-18" }, at("2026-11-18"))).toMatch(/: move the promised day$/);
  });
});

describe("the truck recorded at the pick-up (m2)", () => {
  const c = (atPickup: SignalFacts["atPickup"]) => before({ status: "CONFIRMED", pickupDate: "2026-11-18", confirmedAt: at("2026-11-16"), orderSentAt: at("2026-11-16"), freeMinutes: 120, atPickup });
  const iso = (time: string) => at("2026-11-18", time).toISOString();
  it("is no no-show: it is said standing beyond the free time, and to be stamped once it left", () => {
    expect(said("no_show", c(undefined))).toBe("urgent: No pick-up stamped by 12:00 today");
    expect(said("no_show", c({ arrived: iso("12:25") }))).toBeUndefined();
    expect(said("at_loading", c({ arrived: iso("13:30") }))).toBeUndefined();
    expect(said("at_loading", c({ arrived: iso("12:25") }))).toBe("attention: At loading since 12:25, 1 h 5 min over the free time, still standing");
    expect(said("at_loading", c({ arrived: iso("12:25"), left: iso("14:00") }))).toBe("attention: The truck left the pick-up at 14:00: stamp the pick-up");
  });
});

describe("a failed delivery decided (K15)", () => {
  const failed = at("2026-11-18", "11:00");
  const decided = { kind: "FAILED_DELIVERY", failedReason: "ABSENT", decision: "ABSORB", description: "", waitingMinutes: null, createdAt: failed, decidedAt: AFTERNOON, closedAt: null } as const;
  const c = (over: Partial<SignalFacts> = {}) => said("failed_delivery", facts({ exceptions: [decided], tripCreatedAt: at("2026-11-13"), ...over }));
  it("stays urgent until a redelivery, a return, a delivery notice or a new trip, made after it failed", () => {
    expect(c()).toBe("urgent: Failed delivery: Nobody there — decided, but no redelivery or return arranged");
    for (const next of [{ redeliveryAt: AFTERNOON }, { arrangedAt: [AFTERNOON.toISOString()] }, { tripCreatedAt: AFTERNOON }]) expect(c(next)).toMatch(/^attention: .*not delivered yet$/);
    for (const before of [{ redeliveryAt: at("2026-11-17") }, { arrangedAt: [at("2026-11-17").toISOString()] }]) expect(c(before)).toMatch(/^urgent/);
  });

  const step = (nextStep: object, over: object = {}) => c({ exceptions: [{ ...decided, nextStep: { day: null, note: "", at: AFTERNOON.toISOString(), by: "Eva", ...nextStep } as never, ...over }] });
  it("the next step said on it ends the urgency and is named (step 8)", () => {
    expect(step({ step: "REDELIVER", day: "2026-11-18" })).toBe("attention: Failed delivery: Nobody there — decided, redelivery on Wed 18.11.");
    expect(step({ step: "STORE" })).toBe("attention: Failed delivery: Nobody there — decided, to be stored at our warehouse");
    expect(step({ step: "RETURN" })).toBe("attention: Failed delivery: Nobody there — decided, back to the sender");
    // Who bears it is still to be decided: urgent as before, the step is said.
    expect(step({ step: "STORE" }, { decision: "PENDING", decidedAt: null })).toBe("urgent: Failed delivery: Nobody there — to be stored at our warehouse, who bears the cost is not decided");
  });
  it("a redelivery whose day passed is urgent again, until something newer is arranged", () => {
    const passed = { step: "REDELIVER", day: "2026-11-17", at: at("2026-11-16").toISOString() };
    expect(step(passed, { createdAt: at("2026-11-16", "09:00") })).toBe("urgent: Failed delivery: Nobody there — decided, the redelivery of Tue 17.11. did not happen");
    const old = { ...decided, createdAt: at("2026-11-16", "09:00"), nextStep: { note: "", by: "Eva", ...passed } } as never;
    expect(c({ exceptions: [old], arrangedAt: [at("2026-11-18", "08:00").toISOString()] })).toMatch(/^attention/);
    // It failed once more: the newer one asks for the next step.
    const all = consignmentSignals(facts({ exceptions: [decided, old], tripCreatedAt: at("2026-11-13") }), { today: "2026-11-18", now: AFTERNOON, holidays: [] }).filter((s) => s.kind === "failed_delivery");
    expect(all.map((s) => s.urgent)).toEqual([true, false]);
  });
});
