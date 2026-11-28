import { describe, expect, it } from "vitest";
import type { GateMovement } from "@/hooks/useGateLog";
import { announcedOf, announcedPlatesOf, notedOf, truckCheck, handoverProblem, pickupNotice, pickupReadyWords, plateCheck, plateCheckEach, startPlate, twoPersonLinesOf } from "./releaseProof";

// The web twins of the release proof (C12) and ready for pick-up (S9), Owl Council 2.

const SIGNATURE = `data:image/png;base64,${"A".repeat(300)}`;
const form = { driver: "Jan Novák", plate: "1AB 2345", idLast: "1234", signature: SIGNATURE, plateReason: "" };
const record = (more: Partial<GateMovement> = {}) =>
  ({ plate: "", transportLegs: [], pickup: null, positionRef: "WCZ2026000045", gateRef: "G1", jobNumber: "CZLCL00000296", hblNumber: "HBL1", colli: 4, packing: "pallets", weightKg: 1200, hasPin: true, storage: { lastFreeDay: "2026-12-03" }, ...more }) as unknown as GateMovement;

describe("who takes the cargo", () => {
  // (This test pinned the record's own plate and any OUT leg as announced: changed for Test Council S5-Q2 (b).)
  it("takes the trucks announced from the server's list, and starts the form with the one there is", () => {
    const m = record({ plate: "5EF 0000", announcedPlates: ["1AB 2345", "2CD 6789"] } as Partial<GateMovement>);
    expect(announcedOf(m)).toEqual(["1AB 2345", "2CD 6789"]);
    // An older answer without the list: the pick-up rows and a Trucking trip's OUT leg - never a plate typed at the gate.
    const old = record({ plate: "5EF 0000", transportLegs: [{ leg: "OUT", plate: "5EF 0000" }, { leg: "IN", plate: "9Z9" }] as GateMovement["transportLegs"], pickup: { rows: [{ licensePlate: "2CD 6789" }] } as GateMovement["pickup"] });
    expect(announcedOf(old)).toEqual(["2CD 6789"]);
    const trip = record({ transportLegs: [{ leg: "OUT", plate: "1AB 2345", source: { kind: "trucking", tripRef: "LCZ1" } }] as GateMovement["transportLegs"] });
    expect(announcedPlatesOf([m, trip, old])).toEqual(["1AB 2345", "2CD 6789"]);
    expect(startPlate(["1AB 2345"])).toBe("1AB 2345");
    expect(startPlate(["1AB 2345", "2CD 6789"])).toBe("");
    expect(plateCheck("1ab-2345", ["1AB 2345"])).toBe("matches");
    expect(plateCheck("5EF", ["1AB 2345"])).toBe("differs");
    expect(plateCheck("5EF", [])).toBe("not_announced");
  });

  it("says what is missing, in the server's words", () => {
    expect(handoverProblem(form, [])).toBeNull();
    expect(handoverProblem({ ...form, driver: "" }, [])).toBe("Give the driver's name.");
    expect(handoverProblem({ ...form, idLast: "1" }, [])).toContain("last 3 to 6");
    expect(handoverProblem({ ...form, signature: "" }, [])).toBe("Let the driver sign on the screen.");
    expect(handoverProblem({ ...form, plate: "5EF 0000" }, ["1AB 2345"])).toContain("not the truck announced");
    expect(handoverProblem({ ...form, plate: "5EF 0000", plateReason: "Replacement truck" }, ["1AB 2345"])).toBeNull();
  });

  // Test Council S5-17: two records announced for trucks 1AB2345 and 2CD6789, released to the driver of 1AB2345.
  it("compares a bulk release record by record: a truck announced for one is not announced for the others", () => {
    const each = [["1AB 2345"], ["2CD 6789"]];
    const union = ["1AB 2345", "2CD 6789"];
    // The union said "announced" and asked nothing; the server then refused the second record.
    expect(plateCheck("1AB 2345", union)).toBe("matches");
    expect(plateCheckEach("1AB 2345", each)).toBe("differs");
    expect(handoverProblem(form, union, each)).toContain("not the truck announced for every selected record");
    expect(handoverProblem({ ...form, plateReason: "One truck takes both, agreed with both hauliers" }, union, each)).toBeNull();
    // Announced for each that has an announcement: no reason.
    expect(plateCheckEach("1AB 2345", [["1AB 2345"], ["1ab-2345", "2CD 6789"], []])).toBe("matches");
    expect(handoverProblem(form, union, [["1AB 2345"], []])).toBeNull();
    expect(plateCheckEach("1AB 2345", [[], []])).toBe("not_announced");
  });

  // Review 5, M4: nothing announced, but the office typed 1AB2345 on the record on Monday; 5EF0000 comes on Tuesday.
  it("asks the reason of another truck than the one noted on the record, where none was announced", () => {
    const m = record({ announcedPlates: [], notedPlates: ["1AB 2345"] } as Partial<GateMovement>);
    expect(notedOf(m)).toEqual(["1AB 2345"]);
    expect(truckCheck("5EF 0000", [], ["1AB 2345"])).toBe("differs");
    expect(truckCheck("1ab2345", [], ["1AB 2345"])).toBe("not_announced");
    expect(truckCheck("5EF 0000", [], [])).toBe("not_announced");
    // An announcement decides; the noted plate is not asked about then.
    expect(truckCheck("1AB 2345", ["1AB 2345"], ["7XY 1111"])).toBe("matches");
    const other = { ...form, plate: "5EF 0000" };
    expect(handoverProblem(other, [], [announcedOf(m)], [notedOf(m)])).toContain("not the truck noted on the record");
    expect(handoverProblem({ ...other, plateReason: "Replacement truck" }, [], [announcedOf(m)], [notedOf(m)])).toBeNull();
    expect(handoverProblem(form, [], [announcedOf(m)], [notedOf(m)])).toBeNull();
    // An older answer without the list: nothing is noted.
    expect(notedOf(record())).toEqual([]);
  });

  it("knows the lines whose override takes two people", () => {
    expect(twoPersonLinesOf([{ g: "B/L / release order", s: "Pending" }, { g: "Charges", s: "Pending" }, { g: "Pick-up PIN verified", s: "Pending" }])).toEqual(["B/L / release order", "Pick-up PIN verified"]);
  });
});

describe("ready for pick-up", () => {
  it("says ready, or what it waits for, or nothing", () => {
    expect(pickupReadyWords([])).toMatchObject({ ready: true, notice: true });
    expect(pickupReadyWords(["B/L / release order", "Customs"])).toEqual({ ready: false, notice: false, text: "Not ready for pick-up yet: waiting for B/L / release order, Customs." });
    expect(pickupReadyWords(null)).toBeNull();
  });

  it("names the payment the gate would refuse the release for (Test Council S5-01)", () => {
    expect(pickupReadyWords(["Payment (on prepayment and not paid)"], "customer")).toEqual({ ready: false, notice: false, text: "Not ready for pick-up yet: waiting for Payment (on prepayment and not paid)." });
  });

  it("offers the notice to the customer only when the customer collects (Test Council S5-02)", () => {
    expect(pickupReadyWords([], "customer")).toMatchObject({ ready: true, notice: true, text: expect.stringMatching(/^Ready for pick-up/) });
    expect(pickupReadyWords([], "us")).toMatchObject({ ready: true, notice: false, text: expect.stringMatching(/^Ready for delivery: .*We deliver this cargo ourselves/) });
    expect(pickupReadyWords([], "unknown")).toMatchObject({ ready: true, notice: false, text: expect.stringMatching(/nobody said who collects/) });
    // A record with no shipment: as before.
    expect(pickupReadyWords([], null)).toMatchObject({ ready: true, notice: true });
  });

  it("drafts the notice to the customer, to copy: the app sends nothing", () => {
    const notice = pickupNotice(record(), "OurFuture s.r.o.");
    expect(notice.subject).toBe("Cargo ready for pick-up - CZLCL00000296");
    expect(notice.body).toContain("your cargo (our reference CZLCL00000296, warehouse reference WCZ2026000045, HB/L HBL1) is ready for pick-up at our warehouse.");
    expect(notice.body).toContain("Cargo: 4 pallets, 1,200 kg.");
    expect(notice.body).toContain("pick-up PIN");
    expect(notice.body).toContain("Storage is free until 3 Dec 2026");
    expect(notice.body.endsWith("Kind regards,\nOurFuture s.r.o.")).toBe(true);
    expect(pickupNotice(record({ hasPin: false, storage: null } as unknown as Partial<GateMovement>)).body).not.toMatch(/PIN|Storage is free/);
  });
});

describe("the notice's lines", () => {
  it("leaves no empty line where a sentence does not apply", () => {
    const body = pickupNotice(record({ hasPin: false } as Partial<GateMovement>)).body;
    expect(body).toContain("Cargo: 4 pallets, 1,200 kg.\nThe driver shows an ID document");
    expect(body).not.toMatch(/\n\n\n/);
  });
});
