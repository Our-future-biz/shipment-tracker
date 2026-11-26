import { describe, expect, it } from "vitest";
import type { GateMovement } from "@/hooks/useGateLog";
import { announcedPlatesOf, handoverProblem, pickupNotice, pickupReadyWords, plateCheck, startPlate, twoPersonLinesOf } from "./releaseProof";

// The web twins of the release proof (C12) and ready for pick-up (S9), Owl Council 2.

const SIGNATURE = `data:image/png;base64,${"A".repeat(300)}`;
const form = { driver: "Jan Novák", plate: "1AB 2345", idLast: "1234", signature: SIGNATURE, plateReason: "" };
const record = (more: Partial<GateMovement> = {}) =>
  ({ plate: "", transportLegs: [], pickup: null, positionRef: "WCZ2026000045", gateRef: "G1", jobNumber: "CZLCL00000296", hblNumber: "HBL1", colli: 4, packing: "pallets", weightKg: 1200, hasPin: true, storage: { lastFreeDay: "2026-12-03" }, ...more }) as unknown as GateMovement;

describe("who takes the cargo", () => {
  it("collects the trucks announced, and starts the form with the one there is", () => {
    const m = record({ plate: "1AB 2345", transportLegs: [{ leg: "OUT", plate: "1ab2345" }, { leg: "IN", plate: "9Z9" }] as GateMovement["transportLegs"], pickup: { rows: [{ licensePlate: "2CD 6789" }] } as GateMovement["pickup"] });
    expect(announcedPlatesOf([m])).toEqual(["1AB 2345", "1ab2345", "2CD 6789"]);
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

  it("knows the lines whose override takes two people", () => {
    expect(twoPersonLinesOf([{ g: "B/L / release order", s: "Pending" }, { g: "Charges", s: "Pending" }, { g: "Pick-up PIN verified", s: "Pending" }])).toEqual(["B/L / release order", "Pick-up PIN verified"]);
  });
});

describe("ready for pick-up", () => {
  it("says ready, or what it waits for, or nothing", () => {
    expect(pickupReadyWords([])).toMatchObject({ ready: true });
    expect(pickupReadyWords(["B/L / release order", "Customs"])).toEqual({ ready: false, text: "Not ready for pick-up yet: waiting for B/L / release order, Customs." });
    expect(pickupReadyWords(null)).toBeNull();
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
