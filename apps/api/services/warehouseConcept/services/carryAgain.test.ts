import { describe, expect, it } from "vitest";
import { carriedAgainLabel, carryAgain, lastWorkedDay, ownStampDays, withoutGateDays, WORKED_HERE_EVENTS } from "./switchOver";
import { pragueDate } from "./storage";

// Test Council S4-03: positions brought in before the cut-over day went stale - what the live
// Warehouse received or released until the day never reached them. Pure rule (no database), so the
// plain test run includes it; the follow that applies it is in tests/switchOver.test.ts.

const position = (receivedDay = "", ...kinds: string[]) => ({ receivedDay, events: ["created", ...kinds].map((kind) => ({ kind })) });

describe("what a position brought in earlier still takes from its shipment", () => {
  it("takes the received day the live Warehouse set after the import", () => {
    expect(carryAgain(position(), { warehouseReceivedDate: "2026-11-28" })).toEqual({ received: "2026-11-28", released: "" });
    expect(carriedAgainLabel({ received: "2026-11-28", released: "" })).toBe("Carried over from the Warehouse: received 28.11.2026");
  });

  it("takes a release the live Warehouse made meanwhile, with the received day when the record has none", () => {
    expect(carryAgain(position("2026-11-02", "carriedOver"), { warehouseReceivedDate: "2026-11-02", warehouseReleasedDate: "2026-11-29" })).toEqual({ received: "", released: "2026-11-29" });
    expect(carryAgain(position(), { warehouseReceivedDate: "2026-11-28", warehouseReleasedDate: "2026-11-29" })).toEqual({ received: "2026-11-28", released: "2026-11-29" });
    expect(carriedAgainLabel({ received: "", released: "2026-11-29" })).toBe("Carried over from the Warehouse: released 29.11.2026 — the cargo left before the cut-over");
  });

  it("follows a carried received day the live Warehouse corrected, but keeps a day typed here", () => {
    expect(carryAgain(position("2026-11-02", "carriedOver"), { warehouseReceivedDate: "2026-11-03" })).toEqual({ received: "2026-11-03", released: "" });
    // Typed on the record by a person, never carried: the record's own day stands.
    expect(carryAgain(position("2026-11-02"), { warehouseReceivedDate: "2026-11-03" })).toBeNull();
  });

  it("has nothing to do when the record holds the day, or the shipment has none", () => {
    expect(carryAgain(position("2026-11-02", "carriedOver"), { warehouseReceivedDate: "2026-11-02" })).toBeNull();
    expect(carryAgain(position(), {})).toBeNull();
    expect(carryAgain(position(), { warehouseReceivedDate: "  ", warehouseReleasedDate: null })).toBeNull();
    expect(carryAgain(position(), { warehouseReceivedDate: "soon" })).toBeNull();
    // A day with a time is read by its day.
    expect(carryAgain(position(), { warehouseReceivedDate: "2026-11-28T10:00:00Z" })).toEqual({ received: "2026-11-28", released: "" });
  });

  it("never touches a position worked here: its own stamp, receipt or tally stands, and so does a day the gate wrote", () => {
    for (const kind of WORKED_HERE_EVENTS) {
      expect(carryAgain(position("", kind), { warehouseReceivedDate: "2026-11-28", warehouseReleasedDate: "2026-11-29" }), kind).toBeNull();
    }
    // A gate release voided here leaves its day on the shipment: not read back as the live Warehouse's.
    expect(carryAgain(position("2026-11-02", "impRelease", "stampVoided"), { warehouseReleasedDate: "2026-11-20" })).toBeNull();
    // What only followed the shipment is no work done here.
    expect(carryAgain(position("", "jobNumberFromShipment", "customsFromShipment", "etaWarehouseFromShipment", "refreshedFromShipment"), { warehouseReceivedDate: "2026-11-28" })).not.toBeNull();
  });
});

// Review of fix step 4, B-M1: received here on 2 Dec, the company back to Live on 5 Dec, released by the live
// Warehouse on 8 Dec, switched on again on 15 Dec - the position stayed In Warehouse for good.
describe("a position worked here whose cargo the live Warehouse released while the company was back there", () => {
  const worked = [
    { kind: "created", at: "2026-11-30T09:00:00.000Z" },
    { kind: "gateIn", at: "2026-12-02T08:00:00.000Z" },
    { kind: "shipmentUpdated", at: "2026-12-02T08:00:05.000Z" },
    { kind: "customsFromShipment", at: "2026-12-06T08:00:00.000Z" },
  ];

  it("takes the release when its day is later than the last stamp or gate write made here", () => {
    expect(lastWorkedDay(worked, pragueDate)).toBe("2026-12-02");
    const p = { receivedDay: "2026-12-02", events: worked, lastWorkedDay: lastWorkedDay(worked, pragueDate) };
    expect(carryAgain(p, { warehouseReceivedDate: "2026-12-02", warehouseReleasedDate: "2026-12-08" })).toEqual({ received: "", released: "2026-12-08", worked: true });
    expect(carriedAgainLabel({ received: "", released: "2026-12-08", worked: true })).toBe("Carried over from the Warehouse: released 08.12.2026 — released in the live Warehouse while the company worked there");
  });

  it("never reads back a day this gate wrote itself: a release stamped and voided here is not later than its own void", () => {
    const voided = [...worked, { kind: "impRelease", at: "2026-12-04T10:00:00.000Z" }, { kind: "shipmentUpdated", at: "2026-12-04T10:00:05.000Z" }, { kind: "stampVoided", at: "2026-12-04T11:00:00.000Z" }];
    const p = { receivedDay: "2026-12-02", events: voided, lastWorkedDay: lastWorkedDay(voided, pragueDate) };
    expect(carryAgain(p, { warehouseReleasedDate: "2026-12-04" })).toBeNull();
    // The same day as the last own write is not "later": left alone.
    expect(carryAgain({ ...p, lastWorkedDay: "2026-12-08" }, { warehouseReleasedDate: "2026-12-08" })).toBeNull();
  });

  it("takes no received day into a worked position, and nothing when the shipment is not released", () => {
    const p = { receivedDay: "2026-12-02", events: worked, lastWorkedDay: "2026-12-02" };
    expect(carryAgain(p, { warehouseReceivedDate: "2026-12-05" })).toBeNull();
    expect(carryAgain(p, {})).toBeNull();
  });

  it("reads the last worked day by the Prague day, ignoring what only followed the shipment", () => {
    // 23:30 UTC on 2 Dec is 00:30 on 3 Dec in Prague.
    expect(lastWorkedDay([{ kind: "tallyReceived", at: "2026-12-02T23:30:00.000Z" }, { kind: "blFromShipment", at: "2026-12-20T08:00:00.000Z" }], pragueDate)).toBe("2026-12-03");
    expect(lastWorkedDay([{ kind: "created", at: "2026-12-02T08:00:00.000Z" }], pragueDate)).toBe("");
    expect(lastWorkedDay([{ kind: "gateIn" }, { kind: "gateIn", at: "not a time" }], pragueDate)).toBe("");
  });
});

// Review of Test Council system-26 (the reviewers' carry.mts): a split pick-up - record A released here on 10 Dec,
// record B, received on 3 Dec, still on the floor. A's WH release wrote Warehouse Released = 10 Dec to the shipment,
// and B took it for the live Warehouse's: Released, its storage stopped, its own WH release refused.
describe("a day the gate itself gave the shipment, through another record of it", () => {
  const eventsB = [
    { kind: "created", at: "2026-12-01T08:00:00.000Z" },
    { kind: "positionReceived", at: "2026-12-03T09:00:00.000Z" },
  ];
  const b = { receivedDay: "2026-12-03", events: eventsB, lastWorkedDay: lastWorkedDay(eventsB, pragueDate) };
  const shipment = { warehouseReceivedDate: "2026-12-03", warehouseReleasedDate: "2026-12-10" };

  it("is not carried into the other record: neither A's release nor A's receipt", () => {
    // As it was: B read A's release as the live Warehouse's.
    expect(carryAgain(b, shipment)).toEqual({ received: "", released: "2026-12-10", worked: true });
    expect(carryAgain(b, withoutGateDays(shipment, { received: ["2026-12-03"], released: ["2026-12-10"] }))).toBeNull();
    // A record of the second truck nobody worked yet takes neither day either.
    const unworked = { receivedDay: "", events: [{ kind: "created" }] };
    expect(carryAgain(unworked, shipment)).toEqual({ received: "2026-12-03", released: "2026-12-10" });
    expect(carryAgain(unworked, withoutGateDays(shipment, { received: ["2026-12-03"], released: ["2026-12-10"] }))).toBeNull();
  });

  it("still carries a day the live Warehouse set - one the gate never gave the shipment", () => {
    expect(carryAgain(b, withoutGateDays({ ...shipment, warehouseReleasedDate: "2026-12-12" }, { received: ["2026-12-03"], released: ["2026-12-10"] }))).toEqual({ received: "", released: "2026-12-12", worked: true });
    expect(withoutGateDays({ warehouseReceivedDate: "2026-12-03T00:00:00Z" }, { received: ["2026-12-03"], released: [] })).toMatchObject({ warehouseReceivedDate: "" });
  });

  it("reads the days another record stands stamped on by its own stamps, never by a day carried into it", () => {
    const at = (iso: string) => new Date(iso);
    const released = { visit: "výdej", receivedAt: at("2026-12-03T09:00:00Z"), impRelease: at("2026-12-10T13:00:00Z"), events: [{ kind: "positionReceived" }, { kind: "impRelease" }] };
    expect(ownStampDays(released, pragueDate)).toEqual({ received: "2026-12-03", released: "2026-12-10" });
    // Carried over as received and as released by the live Warehouse: no stamp of its own.
    const carried = { visit: "příjem", gateIn: at("2026-12-02T23:00:00Z"), impRelease: at("2026-12-09T23:00:00Z"), events: [{ kind: "created" }, { kind: "carriedOver" }] };
    expect(ownStampDays(carried, pragueDate)).toEqual({ received: "", released: "" });
    // An inbound gate-in stamped here is its receipt (the Prague day: 23:30 UTC is the next day there).
    expect(ownStampDays({ visit: "příjem", gateIn: at("2026-12-02T23:30:00Z"), events: [{ kind: "gateIn" }] }, pragueDate)).toEqual({ received: "2026-12-03", released: "" });
    // Gone in a container.
    expect(ownStampDays({ visit: "příjem", leftAt: at("2026-12-05T10:00:00Z"), events: [{ kind: "leftInContainer" }] }, pragueDate).released).toBe("2026-12-05");
  });
});
