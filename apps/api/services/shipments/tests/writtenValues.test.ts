import { describe, expect, it } from "vitest";
import { changedByOthers, changedSince, shipmentMrn, tidyText } from "../lib/writtenValues";

describe("the text of a write", () => {
  it("is trimmed; spaces alone clear a field by hand but are left out of a reading (DR faults 11, 18)", () => {
    const sent = { houseBolNumber: "  HBL-1 ", vessel: "   ", customerId: null, containers: [1] };
    expect(tidyText(sent, { vessel: "MSC ANNA" })).toEqual({ houseBolNumber: "HBL-1", vessel: "", customerId: null, containers: [1] });
    expect(tidyText(sent, { vessel: "MSC ANNA" }, true)).toEqual({ houseBolNumber: "HBL-1", customerId: null, containers: [1] });
  });

  it("leaves a value sent back as it is stored: no change of its own", () => {
    expect(tidyText({ cargoDescription: "Parts \n" }, { cargoDescription: "Parts \n" })).toEqual({ cargoDescription: "Parts \n" });
  });
});

describe("a shipment's MRN (DR fault 28)", () => {
  it("is stored clean in the form customs issues, and empty clears it", () => {
    expect(shipmentMrn(" 26cz 5100 0012 3456 78 ")).toEqual({ value: "26CZ51000012345678" });
    expect(shipmentMrn("  ", "26CZ51000012345678")).toEqual({ value: "" });
  });

  it("is refused in any other form, but one kept from before the rule is saved again as it is", () => {
    expect(shipmentMrn("CZ123")).toEqual({ refusal: expect.stringContaining("MRN has 18 characters") });
    expect(shipmentMrn("26CZ1", "26CZ1")).toEqual({ value: "26CZ1" });
  });

  it("is one: several are refused, each named; the same one twice is one", () => {
    const two = shipmentMrn("26CZ51000012345678, 26CZ51000012345679");
    expect(two).toEqual({ refusal: expect.stringContaining("names 2 (26CZ51000012345678, 26CZ51000012345679)") });
  });
});

describe("what changed since the user saw it (DR fault 10)", () => {
  const stored = { vessel: "MSC BELLA", voyage: "", pol: "CNNGB", mrn: null };

  it("names each field written that holds another value now, with that value", () => {
    expect(changedSince({ vessel: "MSC ANNA", voyage: "" }, { vessel: "ONE X", voyage: "12W" }, stored)).toEqual([{ field: "vessel", now: "MSC BELLA" }]);
  });

  it("asks nothing about a field not written, nor one already holding the value written; empty and null are the same", () => {
    expect(changedSince({ vessel: "MSC ANNA" }, { voyage: "12W" }, stored)).toEqual([]);
    expect(changedSince({ vessel: "MSC ANNA" }, { vessel: "MSC BELLA" }, stored)).toEqual([]);
    expect(changedSince({ mrn: "" }, { mrn: "26CZ51000012345678" }, stored)).toEqual([]);
  });

  it("takes a value as it is shown too", () => {
    expect(changedSince({ pol: "Ningbo" }, { pol: "Shanghai" }, stored, (f, v) => (f === "pol" ? "Ningbo" : v))).toEqual([]);
  });
});

describe("the values two people compare", () => {
  it("are the same figure however it is written, but not the same reference", () => {
    expect(changedSince({ totalWeightTons: "1.2" }, { totalWeightTons: "1.5" }, { totalWeightTons: "1.5000" })).toEqual([]);
    expect(changedSince({ voyage: "7" }, { voyage: "8" }, { voyage: "007" })).toEqual([{ field: "voyage", now: "007" }]);
  });

  it("are not the same text beside a link taken off on both sides (MJ31-0907)", () => {
    const stored = { shipperId: null, shipper: "Colleague's text" };
    const saw = { shipperId: "c1" };
    const theirs = [{ field: "shipperId", now: "", name: "Colleague's text" }];
    expect(changedSince(saw, { shipperId: null, shipper: "Mine" }, stored)).toEqual(theirs);
    expect(changedSince(saw, { shipperId: null, shipper: "" }, stored)).toEqual(theirs);
    // Emptied by both, or the same text typed by both; a write that leaves the text alone changes nothing of theirs.
    expect(changedSince(saw, { shipperId: null, shipper: "" }, { shipperId: null, shipper: "" })).toEqual([]);
    expect(changedSince(saw, { shipperId: null, shipper: "Colleague's text" }, stored)).toEqual([]);
    expect(changedSince(saw, { shipperId: null }, stored)).toEqual([]);
  });

  it("name the company or contact a changed link goes with", () => {
    const stored = { shipperId: "c2", shipper: "Beta", customerPicContactId: null, customerPic: "Jan" };
    expect(changedSince({ shipperId: "c1", customerPicContactId: "p1" }, { shipperId: "c3", customerPicContactId: "p2" }, stored)).toEqual([
      { field: "shipperId", now: "c2", name: "Beta" },
      { field: "customerPicContactId", now: "", name: "Jan" },
    ]);
  });
});

describe("a field changed since the user's page showed it", () => {
  const changed = [{ field: "status", now: "C" }];
  const line = (userId: string, oldValue: string | null, newValue: string) => ({ field: "status", userId, oldValue, newValue });
  const others = (...history: ReturnType<typeof line>[]) => changedByOthers(changed, { status: "" }, history, "me");

  it("is nobody else's when every change since is the user's own, however many", () => {
    expect(others(line("me", "B", "C"), line("me", null, "B"))).toEqual([]);
  });

  it("is somebody else's when one of them, or a change the history does not explain, is not", () => {
    expect(others(line("me", "B", "C"), line("colleague", null, "B"))).toEqual(changed);
    expect(others(line("me", null, "B"))).toEqual(changed);
    expect(others()).toEqual(changed);
  });
});
