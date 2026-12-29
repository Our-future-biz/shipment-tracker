import { describe, expect, it } from "vitest";
import { pickupWaitingFor, readyForPickup, REFUSED_AT_GATE, type PickupReadyInput } from "./pickupReady";
import { warehouseStates } from "./warehouseState";
import { announcedPlates, notedPlates, truckCheck, handoverOf, handoverRefusal, handoverWords, liveOverrideRequest, normalizePlate, overrideStep, plateCheck, twoPersonLinesOf } from "./releaseProof";
import { countSummary, expectedOf, inZone, lineOfScan, placesToCorrect, scanLine, scanRefusal, withScan, type CountableLine } from "./stockCount";

// Owl Council 2, step 11, part 3: ready for pick-up (S9), proof of who took the cargo (C12), the stock count (W13). Pure.

const IN = new Date("2026-11-20T08:00:00Z");
const ok = (g: string) => ({ g, s: "OK", note: "" });
const pending = (g: string) => ({ g, s: "Pending", note: "" });
const record = (more: Partial<PickupReadyInput> = {}): PickupReadyInput => ({
  visit: "výdej",
  handling: "Import",
  customsMode: "",
  departureMrn: "26CZ51000012345678",
  status: "In Warehouse",
  overridden: false,
  releaseGates: [ok("B/L / release order"), ok("Customs"), ok("Charges"), ok("Storage settled"), pending("Pick-up PIN verified")],
  gateIn: null,
  receivedAt: IN,
  expReceipt: null,
  impRelease: null,
  leftAt: null,
  gateOut: null,
  ...more,
});

describe("ready for pick-up (S9)", () => {
  it("is cargo in the warehouse with every release line clear but the driver's PIN", () => {
    expect(pickupWaitingFor(record())).toEqual([]);
    expect(readyForPickup(record())).toBe(true);
  });

  it("names what it still waits for, the empty return never among it", () => {
    const m = record({ releaseGates: [pending("B/L / release order"), ok("Customs"), pending("Storage settled"), pending("Empty return planned"), pending("Pick-up PIN verified")] });
    expect(pickupWaitingFor(m)).toEqual(["B/L / release order", "Storage settled"]);
    expect(readyForPickup(m)).toBe(false);
    expect(pickupWaitingFor(record({ status: "Refused" }))).toEqual([REFUSED_AT_GATE]);
  });

  it("reads the lines as the release does: a cleared Customs line without its release MRN still holds", () => {
    expect(pickupWaitingFor(record({ departureMrn: "" }))).toEqual(["Customs"]);
    expect(pickupWaitingFor(record({ departureMrn: "", customsMode: "T2L" }))).toEqual([]);
  });

  it("after a supervisor's override waits for Customs only", () => {
    expect(pickupWaitingFor(record({ overridden: true, releaseGates: [pending("B/L / release order"), ok("Customs")] }))).toEqual([]);
    expect(pickupWaitingFor(record({ overridden: true, releaseGates: [pending("B/L / release order"), pending("Customs")] }))).toEqual(["Customs"]);
  });

  it("does not arise before the cargo is in, once it has left, or for export cargo", () => {
    expect(pickupWaitingFor(record({ receivedAt: null }))).toBeNull();
    expect(pickupWaitingFor(record({ impRelease: IN }))).toBeNull();
    expect(pickupWaitingFor(record({ leftAt: IN }))).toBeNull();
    expect(pickupWaitingFor(record({ handling: "Export" }))).toBeNull();
    // Domestic cargo: its gate-in is its receipt.
    expect(pickupWaitingFor(record({ handling: "Domestic", receivedAt: null, gateIn: IN, releaseGates: [ok("Charges")] }))).toEqual([]);
  });

  it("is a shipment's warehouse state, with what a received one waits for", () => {
    const base = { id: "m1", ref: "WCZ1", gateIn: null, expReceipt: null, impRelease: null, leftAt: null, createdAt: IN, shipmentId: "s1" };
    const [ready] = warehouseStates([{ ...base, ...record() }], new Map());
    expect(ready).toMatchObject({ state: "ready", waitingFor: [] });
    const [waiting] = warehouseStates([{ ...base, ...record({ releaseGates: [pending("B/L / release order")] }) }], new Map());
    expect(waiting).toMatchObject({ state: "received", waitingFor: ["B/L / release order"] });
    // A record read without its lines stays "received", as before.
    const [bare] = warehouseStates([{ ...base, receivedAt: IN }], new Map());
    expect(bare).toMatchObject({ state: "received", waitingFor: [] });
  });

  it("takes a Received in warehouse day typed by hand for the receipt, as the release does (Co-Loading fault 40)", () => {
    const base = { id: "m1", ref: "WCZ1", createdAt: IN, shipmentId: "s1" };
    const typed = record({ receivedAt: null, loadInDate: "2026-11-20" });
    expect(pickupWaitingFor(typed)).toEqual([]);
    // From the start of that day in Prague.
    expect(warehouseStates([{ ...base, ...typed }], new Map())[0]).toMatchObject({ state: "ready", at: "2026-11-19T23:00:00.000Z" });
    // The truck at the gate is the pick-up: the cargo stays received, and what is not clear still holds it.
    const held = record({ receivedAt: null, loadInDate: "2026-11-20", gateIn: IN, releaseGates: [pending("B/L / release order"), ok("Customs")] });
    expect(warehouseStates([{ ...base, ...held }], new Map())[0]).toMatchObject({ state: "received", waitingFor: ["B/L / release order"] });
    expect(readyForPickup(record({ ...typed, status: "Refused" }))).toBe(false);
    // Not received: no day typed, a house its container's tally receives, or a delivery to us, which the receipt receives.
    for (const more of [{ loadInDate: "" }, { tallyDue: true }, { visit: "příjem" }]) {
      const m = { ...typed, ...more };
      expect(pickupWaitingFor(m)).toBeNull();
      expect(warehouseStates([{ ...base, ...m }], new Map())[0]).toMatchObject({ state: "expected", at: null });
    }
  });
});

const SIGNATURE = `data:image/png;base64,${"A".repeat(400)}`;

describe("who took the cargo (C12)", () => {
  it("compares the plate with the trucks announced, letters and digits only", () => {
    expect(normalizePlate(" 1ab 23-45 ")).toBe("1AB2345");
    // An OUT leg a Trucking trip filled is an announcement (this test pinned any OUT leg: changed for S5-Q2 (b)).
    const trip = { kind: "trucking", tripRef: "LCZ2026000007" };
    const announced = announcedPlates({ plate: "", transportLegs: [{ leg: "IN", plate: "9Z9 9999" }, { leg: "OUT", plate: "1AB 2345", source: trip }] }, [{ licensePlate: "2CD-6789" }]);
    expect(announced).toEqual(["1AB 2345", "2CD-6789"]);
    expect(plateCheck("1ab2345", announced)).toBe("matches");
    expect(plateCheck("5EF 0000", announced)).toBe("differs");
    expect(plateCheck("5EF 0000", [])).toBe("not_announced");
  });

  it("counts as announced only what was said before the truck stood at the gate (Test Council S5-Q2 (b))", () => {
    // Typed on the record when the truck checked in - its plate and its OUT leg: no announcement, or the check compares the truck with itself.
    expect(announcedPlates({ plate: "5EF 0000", transportLegs: [{ leg: "OUT", plate: "5EF 0000" }] })).toEqual([]);
    // The plate taken from the shipment counts, while the record still holds it ...
    const pushed = [{ kind: "plateFromShipment", detail: "1AB 2345" }];
    expect(announcedPlates({ plate: "1ab2345", events: pushed })).toEqual(["1ab2345"]);
    // ... and no more once the clerk typed another over it.
    expect(announcedPlates({ plate: "5EF 0000", events: pushed })).toEqual([]);
    // The newest plate from the shipment decides.
    expect(announcedPlates({ plate: "1AB 2345", events: [...pushed, { kind: "plateFromShipment", detail: "7XY 1111" }] })).toEqual([]);
    // The shipment's pick-up rows always count.
    expect(announcedPlates({ plate: "5EF 0000" }, [{ licensePlate: "2CD-6789" }, { licensePlate: " " }])).toEqual(["2CD-6789"]);
  });

  // Review 5, M4: the haulier phones on Monday and the office types 1AB2345 on the record; on Tuesday 5EF0000 comes.
  it("asks the reason of another truck than the one noted on the record, where none was announced (Review 5, M4)", () => {
    const record = { plate: "", transportLegs: [{ leg: "OUT", plate: "1AB 2345" }] };
    const announced = announcedPlates(record);
    const noted = notedPlates(record, announced);
    expect([announced, noted]).toEqual([[], ["1AB 2345"]]);
    const input = { driver: "Jan Novák", plate: "5EF 0000", idLast: "1234", signature: SIGNATURE };
    expect(truckCheck("5EF 0000", announced, noted)).toBe("differs");
    expect(handoverRefusal(input, announced, noted)).toContain("5EF0000 is not the truck noted on this record (1AB2345)");
    const kept = handoverOf({ ...input, plateReason: "Haulier sent a replacement truck" }, announced, "Eva", new Date("2026-11-26T09:00:00Z"), noted);
    expect(kept).toMatchObject({ plateCheck: "differs", plateNoted: true, plateReason: "Haulier sent a replacement truck" });
    expect(handoverWords(kept)).toBe("taken by Jan Novák · 5EF 0000 (not the truck noted on the record: Haulier sent a replacement truck) · ID …1234");
    // The truck noted is the one that came: no reason, and still "no truck was announced".
    expect(handoverRefusal({ ...input, plate: "1ab2345" }, announced, noted)).toBeNull();
    expect(handoverOf({ ...input, plate: "1ab2345" }, announced, "Eva", new Date(), noted)).toMatchObject({ plateCheck: "not_announced", plateReason: "" });
  });

  it("asks no reason only where the record carries no plate at all, and goes by the announcement where there is one", () => {
    const input = { driver: "Jan Novák", plate: "5EF 0000", idLast: "1234", signature: SIGNATURE };
    expect(notedPlates({ plate: "", transportLegs: [{ leg: "OUT", plate: " " }, { leg: "IN", plate: "9Z9 9999" }] }, [])).toEqual([]);
    expect(handoverRefusal(input, [], [])).toBeNull();
    // A truck was announced: the plate typed on the record is not asked about.
    expect(notedPlates({ plate: "7XY 1111" }, ["1AB 2345"])).toEqual([]);
    // A leg a Trucking trip filled is an announcement, never a "noted" plate.
    expect(notedPlates({ plate: "", transportLegs: [{ leg: "OUT", plate: "1AB 2345", source: { kind: "trucking" } }] }, [])).toEqual([]);
  });

  it("asks the driver's name, the plate, the ID's last digits and a signature", () => {
    const input = { driver: "Jan Novák", plate: "1AB 2345", idLast: "1234", signature: SIGNATURE };
    expect(handoverRefusal(input, [])).toBeNull();
    expect(handoverRefusal(null, [])).toContain("Say who takes the cargo");
    expect(handoverRefusal({ ...input, driver: " " }, [])).toBe("Give the driver's name.");
    expect(handoverRefusal({ ...input, plate: "-" }, [])).toBe("Give the truck's plate.");
    expect(handoverRefusal({ ...input, idLast: "12" }, [])).toContain("last 3 to 6");
    expect(handoverRefusal({ ...input, signature: "data:image/png;base64,AA" }, [])).toBe("Let the driver sign on the screen.");
    expect(handoverRefusal({ ...input, signature: `data:image/png;base64,${"A".repeat(400_001)}` }, [])).toContain("too large");
  });

  it("lets another truck than the announced one take the cargo only with the reason, kept with it", () => {
    const input = { driver: "Jan Novák", plate: "5EF 0000", idLast: "x1234", signature: SIGNATURE };
    expect(handoverRefusal(input, ["1AB 2345"])).toContain("5EF0000 is not a truck announced for this pick-up (1AB2345)");
    const withReason = { ...input, plateReason: "Haulier sent a replacement truck" };
    expect(handoverRefusal(withReason, ["1AB 2345"])).toBeNull();
    const kept = handoverOf(withReason, ["1AB 2345"], "Eva", IN);
    expect(kept).toEqual({ driver: "Jan Novák", plate: "5EF 0000", idLast: "X1234", signature: SIGNATURE, plateCheck: "differs", plateReason: "Haulier sent a replacement truck", at: IN.toISOString(), by: "Eva" });
    expect(handoverWords(kept)).toBe("taken by Jan Novák · 5EF 0000 (not the announced truck: Haulier sent a replacement truck) · ID …X1234");
    expect(handoverOf({ ...withReason, plate: "1ab2345" }, ["1AB 2345"], "Eva", IN)).toMatchObject({ plateCheck: "matches", plateReason: "" });
  });

  it("needs a second person to override an open B/L or PIN line, and one manager for the rest", () => {
    const lines = twoPersonLinesOf([pending("B/L / release order"), pending("Storage settled"), ok("Pick-up PIN verified")]);
    expect(lines).toEqual(["B/L / release order"]);
    expect(overrideStep([], null, "u1")).toBe("single");
    expect(overrideStep(lines, null, "u1")).toBe("ask");
    const request = { byUserId: "u1", by: "Eva", at: IN.toISOString(), reason: "telex confirmed by phone", lines };
    expect(overrideStep(lines, request, "u1")).toEqual({ refused: "You asked for this override: a second person confirms an override of B/L / release order." });
    expect(overrideStep(lines, request, "u2")).toBe("confirm");
    // A request older than a day is stale.
    expect(liveOverrideRequest(request, new Date("2026-11-20T20:00:00Z"))).toBe(request);
    expect(liveOverrideRequest(request, new Date("2026-11-21T09:00:00Z"))).toBeNull();
  });
});

describe("the stock count (W13)", () => {
  const line = (id: string, location: string, more: Partial<CountableLine> = {}): CountableLine => ({ id, movementId: `m-${id}`, job: `WCZ${id}`, customer: "Acme", pieces: 2, location, status: "Available", closedAt: null, ...more });
  const lines = [line("1", "A-01-1"), line("2", "A-02-1"), line("3", "B-01-1"), line("4", ""), line("5", "A-03", { status: "Picked" }), line("6", "AB-1")];

  it("takes a zone's lines on hand: the code, then a dash, a digit or nothing", () => {
    expect(["A-04-2", "a04", "A", "AB-01", "B-01"].map((l) => inZone(l, "A"))).toEqual([true, true, true, false, false]);
    expect(expectedOf(lines, "a").map((e) => e.lineId)).toEqual(["1", "2"]);
    expect(expectedOf(lines, "").map((e) => e.lineId)).toEqual(["1", "2", "6", "3"]);
  });

  it("reads a label as its gate record's line, else as a job", () => {
    expect(lineOfScan(lines, "anything", "m-2")?.id).toBe("2");
    expect(lineOfScan(lines, "wcz3", null)?.id).toBe("3");
    expect(lineOfScan(lines, "WCZ5", null)).toBeNull();
    expect(lineOfScan(lines, "nothing", null)).toBeNull();
  });

  it("asks a label and the place it stands in", () => {
    expect(scanRefusal({ code: "WCZ1", location: "A-01-1" }, false)).toBeNull();
    expect(scanRefusal({ code: " ", location: "A-01-1" }, false)).toContain("Scan a label");
    expect(scanRefusal({ code: "WCZ1", location: "" }, false)).toContain("Say where it stands");
    expect(scanRefusal({ code: "WCZ1", location: "A" }, true)).toContain("finished");
  });

  // Review of Test Council system-26: the count refused a place over 40 characters that the receipt, the tally and
  // the floor keep (up to 100) - a line recorded there could not be confirmed where it stands.
  it("takes a place as long as the receipt and the tally keep one (100), not one longer", () => {
    expect(scanRefusal({ code: "WCZ1", location: `A-${"9".repeat(98)}` }, false)).toBeNull();
    expect(scanRefusal({ code: "WCZ1", location: `A-${"9".repeat(99)}` }, false)).toBe("Keep the place to 100 characters.");
  });

  it("says found, moved, extra or unknown; a line scanned again keeps its last scan; what is missing is listed", () => {
    const count = { expected: expectedOf(lines, "A"), lines: [] as ReturnType<typeof scanLine>[] };
    const at = IN;
    let scanned = withScan(count.lines, scanLine(count, lines[0]!, { code: "WCZ1", location: "a-01-1" }, "Petr", at));
    scanned = withScan(scanned, scanLine(count, lines[2]!, { code: "WCZ3", location: "A-05" }, "Petr", at));
    scanned = withScan(scanned, scanLine(count, null, { code: "XYZ", location: "A-05" }, "Petr", at));
    scanned = withScan(scanned, scanLine(count, lines[0]!, { code: "WCZ1", location: "A-09" }, "Petr", at));
    expect(scanned.map((l) => [l.code, l.state, l.recordedLocation, l.foundLocation])).toEqual([
      ["WCZ3", "extra", "B-01-1", "A-05"],
      ["XYZ", "unknown", "", "A-05"],
      ["WCZ1", "moved", "A-01-1", "A-09"],
    ]);
    const summary = countSummary({ ...count, lines: scanned });
    expect(summary).toMatchObject({ expected: 2, counted: 1, found: 0, moved: 1, extra: 1, unknown: 1 });
    expect(summary.missing.map((m) => m.lineId)).toEqual(["2"]);
    expect(placesToCorrect(scanned).map((l) => [l.lineId, l.foundLocation])).toEqual([
      ["3", "A-05"],
      ["1", "A-09"],
    ]);
  });
});
