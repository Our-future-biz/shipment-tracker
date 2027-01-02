import { describe, expect, it } from "vitest";
import { isToTell, kindToTell, lastToldWords, nowWords, offersParty, tickOf, tickRefusal, tickStands, toldInput, usualParty, type CustomerToTell } from "./customersToTell";

const told = { id: "n1", kind: "arrival_notice", label: "Arrival notice", channel: "email", toldTo: "Jana", subject: "", note: "", etaPod: "2027-01-02", etaWarehouse: null, plannedDelivery: null, by: "Eva", at: "2026-12-22T09:00:00Z" };
const c = (over: Partial<CustomerToTell> = {}): CustomerToTell => ({
  shipmentId: "s1", jobNumber: "CZ1", tradeDirection: "Import", customer: "Alfa", consignee: "", customerIsAgent: false, leftBehind: false, arrivedOn: null, arrived: false, delivered: false,
  etaPod: "2027-01-06", etaWarehouse: null, plannedDelivery: null, told: null, moved: [], rolled: false, ...over,
});
const moved = (what: string) => [{ what, told: "2027-01-02", now: "2027-01-06" }];

describe("what there is to tell a customer", () => {
  it("is an arrival notice at first, a status for an export, one with no ETA or one that has arrived", () => {
    expect(kindToTell(c())).toBe("arrival_notice");
    expect([c({ tradeDirection: "Export" }), c({ etaPod: null }), c({ arrived: true })].map(kindToTell)).toEqual(["status", "status", "status"]);
  });

  it("is the date that moved, the ETA before the others, and a roll before all", () => {
    expect(kindToTell(c({ told, moved: [...moved("Delivery"), ...moved("ETA")] }))).toBe("eta_change");
    expect(kindToTell(c({ told, etaWarehouse: "2027-01-08", moved: moved("ETA warehouse") }))).toBe("warehouse_eta_change");
    expect(kindToTell(c({ told, plannedDelivery: "2027-01-10", moved: moved("Delivery") }))).toBe("delivery_advice");
    expect(kindToTell(c({ told, moved: moved("ETA"), rolled: true }))).toBe("rolled");
    // A date taken away has no message of its own.
    expect(kindToTell(c({ told, etaPod: null, moved: moved("ETA") }))).toBe("status");
  });

  it("is something while they were never told, a date moved or it was rolled; nothing once delivered", () => {
    expect([c(), c({ told, moved: moved("ETA") }), c({ told, rolled: true })].every(isToTell)).toBe(true);
    expect([c({ told }), c({ delivered: true })].some(isToTell)).toBe(false);
  });
});

describe("who is told", () => {
  it("is the consignee of an overseas agent's shipment, with the choice shown; else the customer", () => {
    const agents = c({ customerIsAgent: true, consignee: "Beta" });
    expect([usualParty(agents), offersParty(agents)]).toEqual(["consignee", true]);
    expect([usualParty(c({ customerIsAgent: true })), offersParty(c({ consignee: "Beta" }))]).toEqual(["customer", false]);
  });

  it("can't be ticked with nobody to tell", () => {
    expect(tickRefusal(c({ customer: "" }), "customer")).toMatch(/No customer/);
    expect(tickRefusal(c(), "customer")).toBeNull();
  });
});

// Checked on 30 Dec 2026: a tick outlived the notice written meanwhile, and recorded a second one.
describe("a tick", () => {
  const seen = c({ told, moved: moved("ETA") });
  const tick = tickOf(seen, "customer");

  it("stands while there is the same to tell by the same dates", () => {
    expect(tickStands(seen, "customer", undefined, false)).toBe(false);
    expect(tickStands({ ...seen }, "customer", tick, false)).toBe(true);
    // One ticked to be recorded once more, with nothing new to tell, stands too.
    const known = c({ told });
    expect(tickStands(known, "customer", tickOf(known, "customer"), false)).toBe(true);
  });

  it("goes once they were told, a date moved or it was rolled", () => {
    expect(tickStands({ ...seen, moved: [], told: { ...told, id: "n2" } }, "customer", tick, false)).toBe(false);
    expect(tickStands({ ...seen, etaPod: "2027-01-09" }, "customer", tick, false)).toBe(false);
    expect(tickStands({ ...seen, rolled: true }, "customer", tick, false)).toBe(false);
  });

  it("goes when another company is to be told", () => {
    expect(tickStands(seen, "consignee", tick, false)).toBe(false);
    expect(tickStands(seen, "consignee", tick, true)).toBe(false);
    // A colleague put another customer on the shipment: that one was told nothing.
    expect(tickStands({ ...seen, customer: "Gama" }, "customer", tick, false)).toBe(false);
    expect(tickStands({ ...seen, customer: "Gama" }, "customer", tick, true)).toBe(false);
  });

  it("is recorded with the company it was shown for", () => {
    const agents = c({ customerIsAgent: true, consignee: "Beta" });
    expect([toldInput(agents, "consignee").shownTo, toldInput(agents, "customer").shownTo]).toEqual(["Beta", "Alfa"]);
  });

  it("stays on one refused as told already, by the same dates only, and records what was ticked", () => {
    const already = { ...seen, moved: [], told: { ...told, id: "n2" } };
    expect(tickStands(already, "customer", tick, true)).toBe(true);
    expect(tickStands({ ...already, etaPod: "2027-01-09" }, "customer", tick, true)).toBe(false);
    expect(toldInput(already, "customer", "n2", tick.kind)).toMatchObject({ kind: "eta_change", seenTold: "n2" });
  });
});

describe("the row's words", () => {
  it("say what they were last told and what it is now", () => {
    expect(lastToldWords(c({ told }))).toBe("Arrival notice · 22.12.2026 10:00 · to Jana · by Eva");
    expect(nowWords(c({ told, moved: moved("ETA") }))).toBe("ETA 02.01.2027 → 06.01.2027");
    expect(nowWords(c({ rolled: true }))).toBe("Rolled to a later sailing");
    expect([nowWords(c()), nowWords(c({ etaPod: null })), nowWords(c({ delivered: true }))]).toEqual(["ETA 06.01.2027", "No dates yet", "Delivered"]);
    // Arrived: the day it did, and no ETA beside it.
    const arrived = { arrivedOn: "2027-01-05", arrived: true };
    expect(nowWords(c(arrived))).toBe("Arrived 05.01.2027");
    expect(nowWords(c({ ...arrived, told, moved: moved("ETA warehouse") }))).toBe("Arrived 05.01.2027 · ETA warehouse 02.01.2027 → 06.01.2027");
  });

  it("are recorded as the server knows the kind, with the dates shown", () => {
    expect(toldInput(c({ told, etaWarehouse: "2027-01-08", moved: moved("ETA warehouse") }), "consignee", "n1")).toEqual({
      shipmentId: "s1", kind: "eta_change", party: "consignee", shownTo: "", dates: { etaPod: "2027-01-06", etaWarehouse: "2027-01-08", plannedDelivery: null }, seenTold: "n1",
    });
  });
});
