import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { SHOWN_ON_SHIPMENTS, consignmentSignals, recordFacts, type ConsignmentSignalKind } from "../lib/consignmentSignals";
import { screeningFactsOf } from "../lib/signalFacts";
import { listItem } from "../lib/consignmentView";
import { truckingShipmentFacts } from "../lib/operationsFacts";
import type { TruckingConsignmentRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import type { TruckingExceptionRecord } from "../schemas/avizace.schema";

// Council Outlay 16, step 1: the Consignments list and Shipments → Managers read ONE rule. Each case
// goes through both real paths (the list's row, the cockpit's facts); this fails when either starts
// to judge, or to word, anything on its own. Wed 18 Nov 2026, 15:30 Prague; Tue 17 Nov is a holiday.

const TODAY = "2026-11-18";
const NOW = new Date("2026-11-18T14:30:00Z");
const on = (ymd: string) => new Date(`${ymd}T10:00:00Z`);
const FLOOR = { percent: 8, minAmountCzk: 300 };

const consignment = (over: Partial<TruckingConsignmentRecord> = {}) =>
  ({
    id: "c1",
    ref: "TCZ2026000001",
    shipmentId: "s1",
    customerId: "cust",
    customerName: "Alfa",
    scope: "FTL",
    serviceLevel: "D1",
    status: "BOOKED",
    pickupDate: TODAY,
    pickupTime: null,
    pickup: { windowFrom: null, windowTo: null, postcode: "11000", city: "Praha", reference: "" },
    delivery: { postcode: "60200", city: "Brno", avizaceRequired: false },
    load: { palletPlaces: 2, ldm: 1, weightKg: 500, adr: false, b2c: false, goodsValue: { amount: 1, currency: "CZK" } },
    promisedDate: "2026-11-25",
    promisedTime: null,
    sell: null,
    sellCzk: 1000,
    estBuyCzk: 500,
    marginApproval: null,
    notices: [],
    promiseChanges: [],
    internal: false,
    avizace: null,
    tripId: null,
    confirmedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    podReceivedAt: null,
    podCheckedAt: null,
    readyToBillAt: null,
    cancelledAt: null,
    createdAt: on("2026-11-10"),
    ...over,
  }) as unknown as TruckingConsignmentRecord;

const trip = (over: Partial<TruckingTripRecord> = {}) =>
  ({
    id: "t1",
    kind: "FTL",
    haulierCustomerId: "h1",
    haulierName: "Bravo Trans",
    tractorPlate: "1AB 2345",
    driverName: "Jan",
    createdAt: on("2026-11-12"),
    orderSentAt: on("2026-11-13"),
    confirmedAt: null,
    rejectedAt: null,
    cancelledAt: null,
    orderChangedAt: null,
    orderChanges: [],
    charges: null,
    buy: null,
    buyCzk: null,
    ...over,
  }) as unknown as TruckingTripRecord;

const exception = (over: Partial<TruckingExceptionRecord> = {}) =>
  ({ consignmentId: "c1", kind: "DAMAGE", failedReason: null, decision: "PENDING", description: "", waitingMinutes: null, createdAt: on(TODAY), decidedAt: null, closedAt: null, ...over }) as TruckingExceptionRecord;

const planned = { tripId: "t1", status: "PLANNED" as const };
const ordered = { tripId: "t1", status: "ORDERED" as const };
const confirmed = { tripId: "t1", status: "CONFIRMED" as const, confirmedAt: on("2026-11-13") };
const delivered = { tripId: "t1", status: "DELIVERED" as const, pickupDate: "2026-11-09", pickedUpAt: on("2026-11-09"), deliveredAt: on("2026-11-10") };

type Case = [name: string, kinds: ConsignmentSignalKind[], c: Partial<TruckingConsignmentRecord>, t?: Partial<TruckingTripRecord> | null, e?: Partial<TruckingExceptionRecord>[], more?: { adr?: string[]; screening?: "match" }];
/** At least one for each kind Shipments → Managers shows; `kinds`: those of them it must give. */
const CASES: Case[] = [
  ["nothing wrong", [], { pickupDate: "2026-11-27" }],
  ["no trip, pick-up today", ["no_haulier"], {}],
  ["no trip, pick-up passed", ["no_haulier"], { pickupDate: "2026-11-13" }],
  ["order not sent", ["order_not_sent"], { ...planned, pickupDate: "2026-11-19" }, { orderSentAt: null }],
  ["not confirmed, pick-up today", ["haulier_not_confirmed", "no_show"], ordered, {}],
  ["not confirmed, next working day", ["haulier_not_confirmed"], { ...ordered, pickupDate: "2026-11-19" }, {}],
  ["rejected, pick-up next week", ["haulier_not_confirmed"], { ...ordered, pickupDate: "2026-11-25" }, { rejectedAt: on("2026-11-16") }],
  ["rejected, pick-up today", ["haulier_not_confirmed", "no_show"], ordered, { rejectedAt: on("2026-11-16") }],
  ["a cancelled trip is none", ["no_haulier"], { tripId: "t1" }, { cancelledAt: on("2026-11-16"), rejectedAt: on("2026-11-16") }],
  ["changed after sending", ["order_changed"], { ...ordered, pickupDate: "2026-11-25" }, { orderChangedAt: on("2026-11-16"), orderChanges: ["load"] }],
  ["dangerous goods that may not go", ["adr_stopped"], { ...confirmed, pickupDate: "2026-11-19" }, {}, [], { adr: ["no safety adviser is named"] }],
  ["a sanctions hit on the haulier", ["screening_hit"], { ...confirmed, pickupDate: "2026-11-25" }, {}, [], { screening: "match" }],
  ["no-show", ["no_show"], { ...confirmed, pickupTime: "10:00" }, {}],
  ["pick-up passed", ["not_picked_up"], { ...confirmed, pickupDate: "2026-11-16" }, {}],
  ["late", ["late"], { ...delivered, status: "PICKED_UP", deliveredAt: null, promisedDate: "2026-11-16" }, {}],
  ["Express hour passed", ["late"], { ...delivered, status: "PICKED_UP", deliveredAt: null, promisedDate: TODAY, promisedTime: "10:00" }, {}],
  ["failed delivery", ["failed_delivery"], { ...delivered, status: "OUT_FOR_DELIVERY", deliveredAt: null }, {}, [{ kind: "FAILED_DELIVERY", failedReason: "ABSENT" }]],
  ["failed delivery decided", ["failed_delivery"], { ...delivered, status: "OUT_FOR_DELIVERY", deliveredAt: null }, {}, [{ kind: "FAILED_DELIVERY", failedReason: "ABSENT", decision: "ABSORB", decidedAt: on(TODAY) }]],
  ["fresh damage", ["exception_open"], { ...delivered, deliveredAt: on(TODAY) }, {}, [{}]],
  ["waiting time, two working days", ["exception_open"], { ...delivered, deliveredAt: on("2026-11-13") }, {}, [{ kind: "WAITING_TIME", waitingMinutes: 45, createdAt: on("2026-11-13") }]],
  ["waiting time, today", [], { ...delivered, deliveredAt: on(TODAY) }, {}, [{ kind: "WAITING_TIME", waitingMinutes: 45 }]],
  ["a closed exception", [], { ...delivered, deliveredAt: on(TODAY) }, {}, [{ createdAt: on("2026-11-02"), closedAt: on("2026-11-03") }]],
  ["POD missing", ["pod_missing"], { ...delivered, deliveredAt: on("2026-11-12") }, {}],
  ["POD missing, 5 working days", ["pod_missing"], delivered, {}],
  ["what only the list says", [], { ...confirmed, pickupDate: "2026-11-19", sellCzk: 100, notices: [{ text: "A credit is owed" }] as TruckingConsignmentRecord["notices"] }, { driverName: "" }],
  ["both kinds at once", ["not_picked_up", "late", "exception_open"], { ...confirmed, pickupDate: "2026-11-12", promisedDate: "2026-11-13", sellCzk: 100 }, {}, [{ kind: "SHORTAGE", createdAt: on("2026-11-12") }]],
];

const both = ([, , c, t, e, more]: Case, holidays: string[] = []) => {
  const row = consignment(c);
  const run = t ? trip(t) : null;
  const exceptions = (e ?? []).map(exception);
  const screenings = more?.screening && new Map([["h1", more.screening]]);
  const screening = screenings && screeningFactsOf(row, run, screenings);
  const list = listItem(row, run, FLOOR, TODAY, NOW, [], exceptions, [], holidays, screening, {}, { adrStops: more?.adr }).needsAttention;
  const facts = truckingShipmentFacts({
    shipmentIds: ["s1"],
    consignments: [row],
    trips: { legs: [], tripOf: new Map(run ? [["t1", run]] : []) },
    exceptions,
    updates: new Map(),
    adrStops: more?.adr && new Map([[row.id, more.adr]]),
    screenings,
    clock: { today: TODAY, now: NOW, holidays },
  });
  const signals = consignmentSignals({ ...recordFacts(row, run), exceptions, adrStops: more?.adr, screening }, { today: TODAY, now: NOW, holidays });
  return { list, issues: facts[0]?.consignments[0]?.issues ?? [], signals };
};

/** What the list says that the cockpit leaves out, by its own words. */
const LIST_ONLY = [/^A credit is owed$/, /^Margin below the floor/, /^Negative margin$/, /^Confirmed without the truck/, /^At loading since/, /^Customer not told: /];

describe("the Consignments list and Shipments → Managers say the same of a consignment", () => {
  it.each(CASES)("%s", (...one) => {
    for (const holidays of [[], ["2026-11-19"]]) {
      const { list, issues, signals } = both(one, holidays);
      // Word for word and in the same order, beside what only the list says.
      expect(list.filter((text) => !LIST_ONLY.some((r) => r.test(text)))).toEqual(issues.map((i) => i.text));
      // The cockpit's urgency, kind and since are the rule's own.
      expect(issues).toEqual(signals.filter((s) => SHOWN_ON_SHIPMENTS[s.kind]));
    }
    expect(both(one).issues.map((i) => i.kind)).toEqual(one[1]);
  });

  it("the cases cover every kind shown on Shipments → Managers", () => {
    const shown = Object.entries(SHOWN_ON_SHIPMENTS).flatMap(([kind, yes]) => (yes ? [kind] : []));
    expect([...new Set(CASES.flatMap(([, kinds]) => kinds))].sort()).toEqual(shown.sort());
  });
});

describe("the margin below the floor", () => {
  const urgent = (c: Partial<TruckingConsignmentRecord>, orderSentAt: Date | null) =>
    consignmentSignals({ ...recordFacts(consignment(c), trip({ orderSentAt })), belowFloor: true, marginApproved: false, marginCzk: 10 }, { today: TODAY, now: NOW, holidays: [] }).find((s) => s.kind === "margin_below_floor")?.urgent;
  it("is urgent while the order could not go out and the pick-up is up to the next working day (Owl Council 4, F6)", () => {
    expect(urgent(planned, null)).toBe(true);
    expect(urgent({ ...planned, pickupDate: "2026-11-19" }, null)).toBe(true);
    expect(urgent({ ...planned, pickupDate: "2026-11-20" }, null)).toBe(false);
    expect(urgent(ordered, on("2026-11-13"))).toBe(false);
  });

  const judge = (more: object, c: Partial<TruckingConsignmentRecord> = { ...planned, pickupDate: "2026-12-10" }, orderSentAt: Date | null = null) =>
    consignmentSignals({ ...recordFacts(consignment(c), trip({ orderSentAt })), belowFloor: true, marginApproved: false, marginCzk: 10, ...more }, { today: TODAY, now: NOW, holidays: [] }).filter((s) => s.kind.startsWith("margin_"));
  it("is urgent after a working day with no answer, however far the pick-up is (Owl Council 4, K8)", () => {
    expect(judge({ marginAskedAt: on(TODAY) })[0]).toMatchObject({ kind: "margin_below_floor", urgent: false });
    expect(judge({ marginAskedAt: on("2026-11-17") })[0]).toMatchObject({ urgent: true });
    expect(judge({ marginAskedAt: on("2026-11-17") }, ordered, on("2026-11-13"))[0]).toMatchObject({ urgent: false });
  });

  it("refused, it says who and why instead, and is urgent by the pick-up only (F7)", () => {
    const marginRefusal = { byName: "Eva", reason: "Too low", at: "2026-11-10T08:00:00.000Z" };
    expect(judge({ marginRefusal })).toEqual([expect.objectContaining({ kind: "margin_refused", urgent: false, text: expect.stringContaining("refused by Eva: “Too low”") })]);
    expect(judge({ marginRefusal }, planned)[0]).toMatchObject({ kind: "margin_refused", urgent: true });
  });
});

describe("an LTL consignment confirmed with its run", () => {
  it("is not said rejected for an earlier rejection of it, on either screen", () => {
    const { list, issues } = both(["", [], { ...ordered, scope: "LTL" }, { rejectedAt: on("2026-11-13"), confirmedAt: on("2026-11-16") }]);
    expect(list).not.toContain("The haulier rejected the transport order");
    expect(issues.map((i) => i.text)).not.toContain("The haulier rejected the transport order");
  });
});
