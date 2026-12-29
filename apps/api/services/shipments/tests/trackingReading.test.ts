import { describe, expect, it } from "vitest";
import { containersIn, documentEffect, lastFreeDayChangesOf, readingExternalId, readingPreview } from "../lib/trackingReading";
import { clockOf } from "../lib/detentionClock";
import type { ShipmentRecord } from "../schemas/shipment.schema";

const shipment = {
  tradeDirection: "Import",
  freightMode: "Sea Freight",
  pol: "Shanghai",
  pod: "Hamburg",
  estimatedDeparture: "2026-10-01",
  estimatedArrival: "2026-11-10",
  vessel: "",
  voyage: "",
  actualDeparture: null,
  actualArrival: null,
  actualDeliveryDate: null,
} as unknown as ShipmentRecord;
const TODAY = "2026-11-06";
const preview = (extracted: Record<string, string>, s = shipment, containers: string[] = [], kept: string[] = []) => readingPreview(extracted, s, containers, new Set(kept), TODAY);

describe("readingPreview", () => {
  it("lists the facts in the order they happen, with what keeping them does", () => {
    const { facts } = preview({ Discharged: "2026-11-05", ATA: "2026-11-04", ATD: "2026-10-02", Vessel: "EVER GIVEN", Voyage: "123E" });
    expect(facts.map((f) => [f.kind, f.effect, f.sets])).toEqual([
      ["departed", "propose", "ATD"],
      ["arrived", "propose", "ATA"],
      ["discharged", "none", ""],
    ]);
    expect(facts[0]).toMatchObject({ place: "Shanghai", vessel: "EVER GIVEN 123E" });
    expect(facts[1]).toMatchObject({ place: "Hamburg", vessel: "" });
  });

  // Review of system-22: by sea as the field defaults judge it (lib/trackingEvents freightKindOf), Department and direction too.
  it("names a sea job's old carrier code by its port, and leaves a Road Department job's as stored though its Freight Mode says sea", () => {
    const old = { ...shipment, pol: "Shanghai Hongqiao International Apt (CNSHA)" } as ShipmentRecord;
    expect(preview({ ATD: "2026-10-02" }, old).facts[0]).toMatchObject({ place: "Shanghai (CNSHA)" });
    expect(preview({ ATD: "2026-10-02" }, { ...old, department: "Road Department" }).facts[0]).toMatchObject({ place: "Shanghai Hongqiao International Apt (CNSHA)" });
  });

  it("says what a train is doing", () => {
    const { facts } = preview({ ATA: "2026-11-04" }, { ...shipment, freightMode: "Rail Freight" });
    expect(facts[0]!.label).toBe("Arrived at the terminal");
  });

  it("sets a new ETA itself and drops one that moved nothing", () => {
    expect(preview({ "New ETA": "2026-11-20" }).facts[0]).toMatchObject({ kind: "eta_changed", effect: "apply", sets: "ETA", note: "From a document" });
    expect(preview({ "New ETA": "2026-11-10" }).facts).toEqual([]);
  });

  it("proposes no date the shipment already has", () => {
    expect(preview({ ATA: "2026-11-04" }, { ...shipment, actualArrival: "2026-11-04" }).facts[0]).toMatchObject({ effect: "none", sets: "" });
  });

  it("keeps a hold, a free day and an availability as dated today", () => {
    const { facts } = preview({ "Customs Hold": "X-ray", "Available From": "2026-11-08", "Last Free Day": "2026-11-12" });
    expect(facts).toEqual([
      expect.objectContaining({ kind: "hold", occurredOn: TODAY, note: "X-ray" }),
      expect.objectContaining({ kind: "note", occurredOn: TODAY, note: "Available from 08.11.2026" }),
      expect.objectContaining({ kind: "note", occurredOn: TODAY, note: "Last free day 12.11.2026" }),
    ]);
  });

  it("knows a hold or a note read again on another day as kept already", () => {
    const keptYesterday = [
      readingExternalId({ kind: "hold", occurredOn: "2026-11-05", note: "X-ray" }),
      readingExternalId({ kind: "note", occurredOn: "2026-11-05", note: "Last free day 12.11.2026" }),
      readingExternalId({ kind: "arrived", occurredOn: "2026-11-05", note: "" }),
    ];
    const { facts } = preview({ "Customs Hold": "X-ray", "Last Free Day": "2026-11-12", ATA: "2026-11-04" }, shipment, [], keptYesterday);
    expect(facts.map((f) => [f.kind, f.alreadyKept])).toEqual([["arrived", false], ["hold", true], ["note", true]]);
  });

  it("ignores what is not a day", () => {
    expect(preview({ ATA: "soon", ATD: "2026-02-31" }).facts).toEqual([]);
  });

  it("says what can't be kept and what is kept already", () => {
    const { facts } = preview({ ATA: "2027-01-01", ATD: "2026-10-02" }, shipment, [], [readingExternalId({ kind: "departed", occurredOn: "2026-10-02", note: "" })]);
    expect(facts[0]).toMatchObject({ kind: "departed", alreadyKept: true, refusal: "" });
    expect(facts[1]).toMatchObject({ kind: "arrived", alreadyKept: false });
    expect(facts[1]!.refusal).toContain("later than tomorrow");
  });

  it("warns when none of the containers named is on the shipment", () => {
    expect(preview({ "Container Numbers": "MSKU 123456-7" }, shipment, ["CSQU3054383"])).toMatchObject({ containersFound: ["MSKU1234567"], otherShipment: true });
    expect(preview({ "Container Numbers": "csqu3054383, MSKU1234567" }, shipment, ["CSQU3054383"]).otherShipment).toBe(false);
    expect(preview({ "Container Numbers": "MSKU1234567" }).otherShipment).toBe(false);
    expect(preview({}, shipment, ["CSQU3054383"]).otherShipment).toBe(false);
  });
});

describe("boxes discharged or returned on different days (DR fault 15)", () => {
  const A = "MSCU4839205";
  const B = "TGHU7712046";
  const clock = (box: string, facts: { kind: string; occurredOn: string; containerNumber: string }[]) =>
    clockOf({ containerNumber: box, freeTimeDays: 7, freeTimeFrom: "discharge", lastFreeDay: null }, facts.map((f) => ({ ...f, effect: "none" })), "2026-12-31");

  it("tells what happened to the boxes a notice names of each of them, so each return stops its own clock", () => {
    const first = preview({ Discharged: "2026-11-01", "Container Numbers": `${A}, ${B}` }, shipment, [A, B]).facts;
    expect(first.map((f) => [f.kind, f.occurredOn, f.containerNumber])).toEqual([["discharged", "2026-11-01", A], ["discharged", "2026-11-01", B]]);
    const back = [preview({ "Empty Returned": "2026-11-05", "Container Numbers": A }, shipment, [A, B]).facts, preview({ "Empty Returned": "2026-11-06", "Container Numbers": B }, shipment, [A, B]).facts];
    const all = [...first, ...back.flat()];
    expect(clock(A, all).stopDay).toBe("2026-11-05");
    expect(clock(B, all).stopDay).toBe("2026-11-06");
    // The box not named is still out.
    expect(clock(B, [...first, ...back[0]!]).stopDay).toBeNull();
  });

  it("takes each box's own day where the notice gives them one by one, the shared day for the others", () => {
    const { facts } = preview({ "Empty Returned": "2026-11-04", "Container Numbers": `${A}, ${B}`, "Container Dates": `${B} | Empty Returned | 2026-11-06` }, shipment, [A, B]);
    expect(facts.map((f) => [f.containerNumber, f.occurredOn])).toEqual([[B, "2026-11-06"], [A, "2026-11-04"]]);
    const boxes = [{ id: "a", containerNumber: A }, { id: "b", containerNumber: B }];
    expect(lastFreeDayChangesOf({ "Container Dates": `${A} | Last Free Day | 2026-12-29; ${B} | Last Free Day | 2026-12-31` }, boxes)).toEqual([
      { day: "2026-12-29", containerIds: ["a"], containerNumbers: [A], replaces: "" },
      { day: "2026-12-31", containerIds: ["b"], containerNumbers: [B], replaces: "" },
    ]);
  });

  it("stays a fact of the whole shipment when no box is named, under the id it always had", () => {
    expect(preview({ Discharged: "2026-11-01" }, shipment, [A, B]).facts.map((f) => f.containerNumber)).toEqual([""]);
    expect(readingExternalId({ kind: "discharged", occurredOn: "2026-11-01", note: "", containerNumber: "" })).toBe("document:discharged:2026-11-01:");
    expect(readingExternalId({ kind: "discharged", occurredOn: "2026-11-01", note: "", containerNumber: A })).toBe(`document:discharged:2026-11-01::${A}`);
  });
});

describe("the vessel a notice names", () => {
  const held = { ...shipment, vessel: "EVER GIVEN", voyage: "123E" } as ShipmentRecord;
  it("is a change while nothing has sailed", () => {
    expect(preview({ Vessel: "EVER TEST" }, held).vesselChange).toEqual({ vessel: "EVER TEST", voyage: "123E", replaces: { vessel: "EVER GIVEN", voyage: "123E" } });
    expect(preview({ Voyage: "9W" }, held).vesselChange).toEqual({ vessel: "EVER GIVEN", voyage: "9W", replaces: { vessel: "EVER GIVEN", voyage: "123E" } });
  });
  it("is no change when it is the same, or gone", () => {
    expect(preview({ Vessel: "ever given", Voyage: "123e" }, held).vesselChange).toBeNull();
    expect(preview({}, held).vesselChange).toBeNull();
    expect(preview({ Vessel: "EVER TEST" }, { ...held, actualDeparture: "2026-10-02" } as ShipmentRecord).vesselChange).toBeNull();
  });
});

describe("containersIn", () => {
  it("reads numbers however they are written", () => {
    expect(containersIn("MSKU 123456-7, msmu2727277 and MSKU1234567")).toEqual(["MSKU1234567", "MSMU2727277"]);
    expect(containersIn(undefined)).toEqual([]);
  });
});

describe("documentEffect", () => {
  it("never sets the customs status", () => {
    expect(documentEffect("customs_released", shipment, TODAY).mode).toBe("none");
  });
});

describe("the last free day a notice states", () => {
  const boxes = [{ id: "a", containerNumber: "CSQU3054383" }, { id: "b", containerNumber: "MSKU1234565" }];
  it("goes on the boxes it names", () => {
    expect(lastFreeDayChangesOf({ "Last Free Day": "2026-11-12", "Container Numbers": "csqu 305438-3" }, boxes)).toEqual([{ day: "2026-11-12", containerIds: ["a"], containerNumbers: ["CSQU3054383"], replaces: "" }]);
  });
  it("goes on all of them when it names no container at all", () => {
    expect(lastFreeDayChangesOf({ "Last Free Day": "2026-11-12" }, boxes)[0]?.containerIds).toEqual(["a", "b"]);
  });
  it("is nothing for this job when it names only other boxes", () => {
    expect(lastFreeDayChangesOf({ "Last Free Day": "2026-11-12", "Container Numbers": "ZZZU1234567" }, boxes)).toEqual([]);
  });
  it("is nothing without a day or a box, or when it is the day they have", () => {
    expect(lastFreeDayChangesOf({}, boxes)).toEqual([]);
    expect(lastFreeDayChangesOf({ "Last Free Day": "soon" }, boxes)).toEqual([]);
    // Boxes that had different days are told apart, each with the day it replaces.
    const held = [{ ...boxes[0]!, lastFreeDay: "2026-11-10" }, boxes[1]!];
    expect(lastFreeDayChangesOf({ "Last Free Day": "2026-11-12" }, held).map((c) => [c.replaces, c.containerIds])).toEqual([["2026-11-10", ["a"]], ["", ["b"]]]);
    expect(lastFreeDayChangesOf({ "Last Free Day": "2026-11-12" }, [])).toEqual([]);
    expect(lastFreeDayChangesOf({ "Last Free Day": "2026-11-12" }, [{ id: "a", containerNumber: "CSQU3054383", lastFreeDay: "2026-11-12" }])).toEqual([]);
  });
});
