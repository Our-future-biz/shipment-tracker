import { describe, expect, it } from "vitest";
import { blLineDiffers, blLineFromShipment, blPendingNote } from "./releaseLines";

// WHC-1259: a new import record linked to a shipment was born with the generic "original or telex awaited",
// and a refresh leaves a waiting line as it is - so the full note never came.
describe("the waiting B/L line of a new import record", () => {
  it("linked to a shipment: the note the shipment's facts give a waiting line, which a refresh then leaves alone", () => {
    const fromShipment = blLineFromShipment({});
    expect(blPendingNote(true)).toBe("the shipment's own original, telex release or delivery order awaited — recorded in Shipments");
    expect(blPendingNote(true)).toBe(fromShipment.note);
    expect(blLineDiffers({ s: "Pending", note: blPendingNote(true) }, fromShipment)).toBe(false);
  });

  it("not linked: the generic note", () => {
    expect(blPendingNote(false)).toBe("original or telex awaited");
  });
});
