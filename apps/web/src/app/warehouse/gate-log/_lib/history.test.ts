import { describe, expect, it } from "vitest";
import { categoryCounts, categoryOf, historyDays, isCurrentStamp, voidNoticeTitle, voidNoticeType } from "./history";

const ev = (kind: string, at: string, label = kind) => ({ kind, label, at, by: "Eva" });

describe("history categories", () => {
  it("sorts event kinds into categories", () => {
    expect(categoryOf("gateIn")).toBe("stamps");
    expect(categoryOf("stampVoided")).toBe("voids");
    expect(categoryOf("override")).toBe("release");
    // The two-person override's lines, and an override cleared when a line it passed went back to Pending.
    for (const kind of ["overrideAsked", "overrideWithdrawn", "overrideCleared"]) expect(categoryOf(kind), kind).toBe("release");
    expect(categoryOf("pinCheckFailed")).toBe("release");
    expect(categoryOf("pickupPinVerified")).toBe("release");
    expect(categoryOf("exceptionOpened")).toBe("exceptions");
    expect(categoryOf("shipmentUpdateFailed")).toBe("shipment");
    expect(categoryOf("customsFromShipment")).toBe("shipment");
    expect(categoryOf("sectionSaved")).toBe("records");
    expect(categoryOf("labelPrinted")).toBe("records");
    expect(categoryOf("somethingNew")).toBe("records");
  });
  it("puts the container, tally and re-weigh events together, their voids with the voids", () => {
    for (const k of ["reweighed", "addedToContainer", "removedFromContainer", "stuffed", "unstuffed", "leftInContainer", "notLoaded", "tallyReceived", "tallyShort", "tallyNotArrived", "positionReceived"]) {
      expect(categoryOf(k)).toBe("cargo");
    }
    expect(categoryOf("tallyVoided")).toBe("voids");
    expect(categoryOf("leftInContainerVoided")).toBe("voids");
    expect(categoryOf("positionReceiptVoided")).toBe("voids");
    expect(categoryCounts([ev("reweighed", "2026-10-14T08:00:00Z")])).toMatchObject({ cargo: 1 });
  });
  it("counts per category", () => {
    const counts = categoryCounts([ev("gateIn", "2026-10-14T08:00:00Z"), ev("gateOut", "2026-10-14T09:00:00Z"), ev("archived", "2026-10-14T10:00:00Z")]);
    expect(counts).toMatchObject({ stamps: 2, records: 1, voids: 0 });
  });
});

describe("history days", () => {
  const events = [
    ev("created", "2026-10-13T21:30:00Z"), // 23:30 Prague, the 13th
    ev("gateIn", "2026-10-13T22:30:00Z"), // 00:30 Prague, the 14th
    ev("releaseGate", "2026-10-14T08:00:00Z", "first"),
    ev("releaseGate", "2026-10-14T08:00:00Z", "second"),
  ];
  it("groups by Prague day, newest first, same-time events latest first", () => {
    const days = historyDays(events);
    expect(days.map((d) => d.day)).toEqual(["2026-10-14", "2026-10-13"]);
    expect(days[0]!.events.map((e) => e.label)).toEqual(["second", "first", "gateIn"]);
  });
  it("keeps only the chosen categories", () => {
    const days = historyDays(events, ["stamps"]);
    expect(days.flatMap((d) => d.events.map((e) => e.kind))).toEqual(["gateIn"]);
  });
});

describe("current stamp", () => {
  it("is voidable only while the record still carries that stamp", () => {
    const m = { gateIn: "2026-10-14T08:00:00.000Z", gateOut: null, impRelease: null, expDraft: null, expReceipt: null };
    expect(isCurrentStamp(m, { kind: "gateIn", at: "2026-10-14T08:00:00Z" })).toBe(true);
    expect(isCurrentStamp(m, { kind: "gateIn", at: "2026-10-13T08:00:00Z" })).toBe(false); // stamped again since
    expect(isCurrentStamp(m, { kind: "gateOut", at: "2026-10-14T08:00:00Z" })).toBe(false);
    expect(isCurrentStamp(m, { kind: "releaseGate", at: "2026-10-14T08:00:00Z" })).toBe(false);
  });
});

// Test Council S3-04: a void takes the stamp's day back on the shipment; the notice no longer sends people to Shipments.
describe("the notice of a void", () => {
  it("is titled by what is left to do: nothing when the gate takes the day back", () => {
    expect(voidNoticeTitle("The shipment's warehouse released date (27.11.2026) was set from this stamp: the gate takes it back on the shipment — nothing to correct in Shipments.")).toBe("Shipment's date taken back");
    expect(voidNoticeTitle("The warehouse released date this gate-out set on the houses' shipments is taken back by the gate — nothing to correct in Shipments.", true)).toBe("Shipments' date taken back");
    expect(voidNoticeTitle("The shipment's warehouse received date was being sent from this tally at the moment of the void — if it reaches the shipment, the gate takes it back.")).toBe("Shipment's date taken back");
  });
  it("still says the shipment may need correcting for what a void cannot take back", () => {
    expect(voidNoticeTitle("The shipment is not changed back — its plate number was (or is being) set from this stamp. Check it in Shipments and correct it if needed.")).toBe("Shipment may need correcting");
    expect(voidNoticeTitle("The void does not take this back: the release on prepayment recorded from this stamp stays in its history and on its Tracking tab.")).toBe("Shipment may need correcting");
  });
  it("names the master job when the seal of a voided close stayed on it", () => {
    expect(voidNoticeTitle("The seal S1 was not taken off the master job: the master job could not be reached — clear it on the master job's container line by hand.", true)).toBe("Master job's seal may need correcting");
  });
  it("only tells what became of the seal when nothing is left to do", () => {
    const done = "Seal S1 taken off master job MCZ1: O1, there before the close, is back.";
    expect([voidNoticeTitle(done, true), voidNoticeType(done)]).toEqual(["Seal on the master job", "info"]);
    expect(voidNoticeType("The seal S1 was not taken off the master job: the master job could not be reached — clear it on the master job's container line by hand.")).toBe("warning");
    expect(voidNoticeType("The void does not take this back: the release on prepayment recorded from this stamp stays in its history.")).toBe("warning");
  });
  it("files the new history lines under the shipment", () => {
    for (const kind of ["shipmentDayTakeBack", "shipmentDayKept", "shipmentOwnerChanged"]) expect(categoryOf(kind)).toBe("shipment");
  });
});
