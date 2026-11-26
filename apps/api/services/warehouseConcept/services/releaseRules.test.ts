import { describe, expect, it } from "vitest";
import { BL_GATE, blFollowsShipment, blLineDiffers, blLineFromShipment, holdResolveRefusal } from "./releaseLines";
import { evidenceLocked, evidenceLockRefusal } from "./evidenceLock";
import { releaseTimeRefusal } from "./releaseTime";

// Owl Council 2, step 6: who clears a release line (W4), evidence after the cargo left (C6) and the
// real time of a release (W11). Pure rules: they run in the plain test run; the saves that use them
// are tested with the database (tests/councilStep6.test.ts).

describe("the B/L line follows the shipment (W4)", () => {
  it("only on an import record linked to a shipment", () => {
    expect(blFollowsShipment({ shipmentId: "s1", handling: "Import" })).toBe(true);
    expect(blFollowsShipment({ shipmentId: null, handling: "Import" })).toBe(false);
    expect(blFollowsShipment({ shipmentId: "s1", handling: "Export" })).toBe(false);
  });

  it("is OK once the originals, the telex release or the delivery order is recorded there, and names which", () => {
    expect(blLineFromShipment({})).toEqual({ g: BL_GATE, s: "Pending", note: "original, telex release or delivery order awaited — recorded in Shipments" });
    expect(blLineFromShipment({ telexReleaseReceivedDate: "2026-11-24" })).toEqual({ g: BL_GATE, s: "OK", note: "telex release 24.11.2026 (Shipments)" });
    expect(blLineFromShipment({ originalsReceivedDate: "2026-11-20", deliveryOrderDate: "2026-11-25", telexReleaseReceivedDate: null }).note).toBe(
      "delivery order 25.11.2026 · originals received 20.11.2026 (Shipments)",
    );
  });

  it("is written only when it differs from the stored line, and never added where there is none", () => {
    const line = blLineFromShipment({ telexReleaseReceivedDate: "2026-11-24" });
    expect(blLineDiffers({ s: "Pending", note: "original or telex awaited" }, line)).toBe(true);
    // A line ticked by hand before the rule goes back to what the shipment says.
    expect(blLineDiffers({ s: "OK", note: "original or telex awaited" }, blLineFromShipment({}))).toBe(true);
    expect(blLineDiffers({ ...line }, line)).toBe(false);
    expect(blLineDiffers({ s: "OK", note: "originals received 20.11.2026 (Shipments)" }, line)).toBe(true);
    // A line already waiting is left alone, whatever its words.
    expect(blLineDiffers({ s: "Pending", note: "original or telex awaited" }, blLineFromShipment({}))).toBe(false);
    expect(blLineDiffers(undefined, line)).toBe(false);
  });
});

describe("who resolves an exception hold (W4)", () => {
  it("a manager, or the record's Shipment Owner", () => {
    expect(holdResolveRefusal({ isManager: true, userEmail: "", shipmentOwner: "" })).toBeNull();
    expect(holdResolveRefusal({ isManager: false, userEmail: "Eva@Firma.cz ", shipmentOwner: "eva@firma.cz" })).toBeNull();
    expect(holdResolveRefusal({ isManager: false, userEmail: "gate@firma.cz", shipmentOwner: "eva@firma.cz" })).toBe(
      "An exception hold is resolved by the record's Shipment Owner (eva@firma.cz) or a manager",
    );
    expect(holdResolveRefusal({ isManager: false, userEmail: "gate@firma.cz", shipmentOwner: " " })).toMatch(/has no Shipment Owner yet$/);
    // Nobody known signing in is never the owner of a record with none.
    expect(holdResolveRefusal({ isManager: false, userEmail: "", shipmentOwner: "" })).not.toBeNull();
  });
});

describe("evidence of cargo that has left (C6)", () => {
  it("is locked once the cargo is released or left in a container", () => {
    expect(evidenceLocked({ impRelease: null, leftAt: null })).toBe(false);
    expect(evidenceLocked({ impRelease: new Date() })).toBe(true);
    expect(evidenceLocked({ leftAt: "2026-11-26T08:00:00Z" })).toBe(true);
  });

  it("is changed by a manager only, with a reason; before the cargo leaves by anyone", () => {
    expect(evidenceLockRefusal("This file", { locked: false, isManager: false, reason: "" })).toBeNull();
    expect(evidenceLockRefusal("This file", { locked: true, isManager: false, reason: "wrong photo" })).toEqual({ denied: expect.stringMatching(/^This file is evidence of cargo that has left — only a manager/) });
    expect(evidenceLockRefusal("The survey (receipt)", { locked: true, isManager: true, reason: " no " })).toEqual({ refused: expect.stringMatching(/give a reason for changing it \(at least 5 characters\)$/) });
    expect(evidenceLockRefusal("This file", { locked: true, isManager: true, reason: "Photo of another job" })).toBeNull();
  });
});

describe("the real time of a WH release (W11)", () => {
  const stampedAt = new Date("2026-11-26T07:30:00Z");
  const base = { isManager: true, released: stampedAt, stampedAt, notBefore: [], reason: "Truck left the evening before" };
  const at = (iso: string) => new Date(iso);

  it("is set by a manager, earlier than the stamp, by 24 hours at most, with a reason", () => {
    expect(releaseTimeRefusal({ ...base, wanted: at("2026-11-25T16:10:00Z") })).toBeNull();
    expect(releaseTimeRefusal({ ...base, wanted: at("2026-11-25T07:30:00Z") })).toBeNull();
    expect(releaseTimeRefusal({ ...base, isManager: false, wanted: at("2026-11-25T16:10:00Z") })).toEqual({ denied: "Only a manager sets the real time of a WH release" });
    expect(releaseTimeRefusal({ ...base, wanted: at("2026-11-25T07:29:59Z") })).toEqual({ refused: expect.stringMatching(/at most 24 hours before the stamp/) });
    expect(releaseTimeRefusal({ ...base, wanted: stampedAt })).toEqual({ refused: expect.stringMatching(/earlier than the stamp/) });
    expect(releaseTimeRefusal({ ...base, wanted: at("2026-11-26T09:00:00Z") })).toEqual({ refused: expect.stringMatching(/never set later/) });
    expect(releaseTimeRefusal({ ...base, wanted: null })).toEqual({ refused: "Give the time the truck really left" });
    expect(releaseTimeRefusal({ ...base, released: null, wanted: at("2026-11-25T16:10:00Z") })).toEqual({ refused: expect.stringMatching(/not released yet/) });
    expect(releaseTimeRefusal({ ...base, reason: "ok", wanted: at("2026-11-25T16:10:00Z") })).toEqual({ refused: "Give a reason (at least 5 characters)" });
  });

  it("is never before the truck came in or the cargo was received, and the 24 hours count from the stamp itself", () => {
    expect(releaseTimeRefusal({ ...base, notBefore: [at("2026-11-25T17:00:00Z"), null], wanted: at("2026-11-25T16:10:00Z") })).toEqual({ refused: expect.stringMatching(/cannot be before/) });
    expect(releaseTimeRefusal({ ...base, notBefore: [at("2026-11-25T15:00:00Z")], wanted: at("2026-11-25T16:10:00Z") })).toBeNull();
    // Corrected once already: a second correction cannot walk it back a further day.
    const corrected = at("2026-11-25T16:10:00Z");
    expect(releaseTimeRefusal({ ...base, released: corrected, wanted: at("2026-11-24T16:10:00Z") })).toEqual({ refused: expect.stringMatching(/at most 24 hours/) });
    expect(releaseTimeRefusal({ ...base, released: corrected, wanted: corrected })).toEqual({ refused: "That is the release time already" });
    expect(releaseTimeRefusal({ ...base, released: corrected, wanted: at("2026-11-25T18:00:00Z") })).toBeNull();
  });
});
