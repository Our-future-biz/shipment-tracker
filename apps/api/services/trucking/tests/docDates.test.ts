import { describe, expect, it } from "vitest";
import { cmrDoc, loadingText, transportOrderDoc, unloadByText, windowText, EMPTY_PARTY } from "../lib/truckingDocs";
import type { LoadInput, StopInput } from "../interfaces/interfaces";

const stop = (): StopInput => ({
  siteId: null,
  name: "Alfa s.r.o.",
  street: "Dlouhá 1",
  postcode: "110 00",
  city: "Praha",
  country: "CZ",
  windowFrom: null,
  windowTo: null,
  contactName: "",
  contactPhone: "",
  avizaceRequired: false,
  reference: "",
  notes: "",
});
const load = (): LoadInput => ({
  pieces: 10,
  palletPlaces: 10,
  ldm: 4,
  weightKg: 5000,
  cbm: 20,
  adr: false,
  adrUn: "",
  adrClass: "",
  adrPackingGroup: "",
  nonStackable: false,
  tailLift: false,
  b2c: false,
  description: "Machine parts",
});

// The days and times a document prints, in its own language (TRC-0858), and the CMR's box 4 date (TRC-0657).

describe("days and times in the document's language", () => {
  it("a Czech document prints Czech days and words, an English one English, a bilingual one both words", () => {
    expect(windowText("2026-12-17T07:00:00Z", "2026-12-17T11:00:00Z", "cs")).toBe("17. 12. 2026, 08:00–12:00");
    expect(windowText("2026-12-17T07:00:00Z", null, "cs")).toBe("17. 12. 2026, od 08:00");
    expect(windowText(null, "2026-12-17T11:00:00Z", "cs")).toBe("17. 12. 2026, do 12:00");
    expect(windowText(null, "2026-12-17T11:00:00Z", "en")).toBe("17 Dec 2026, by 12:00");
    expect(windowText(null, "2026-12-17T11:00:00Z", "both")).toBe("17. 12. 2026, do / by 12:00");
    expect(windowText("2026-12-17T07:00:00Z", null, "both")).toBe("17. 12. 2026, od / from 08:00");
    expect(windowText("2026-12-17T07:00:00Z", "2026-12-17T11:00:00Z", "both")).toBe("17. 12. 2026, 08:00–12:00");
    expect(unloadByText({ promisedDate: "2026-12-18", serviceLevel: "D2" }, "both")).toBe("do / by 18. 12. 2026");
    expect(loadingText("2026-12-17", "08:00", "both")).toBe("17. 12. 2026, 08:00");
    expect(unloadByText({ promisedDate: "2026-12-18", serviceLevel: "D2" }, "cs")).toBe("do 18. 12. 2026");
    expect(unloadByText({ promisedDate: "2026-12-18", promisedTime: "10:00", serviceLevel: "EXP_1000" }, "cs")).toBe("18. 12. 2026, do 10:00");
    expect(unloadByText({ promisedDate: "2026-12-18", serviceLevel: "D2" })).toBe("by 18 Dec 2026");
    expect(loadingText("2026-12-17", "08:00", "cs")).toBe("17. 12. 2026, 08:00");
  });

  it("a Czech transport order says its loading day and unload-by in Czech", () => {
    const doc = transportOrderDoc({
      language: "cs",
      issuedAt: new Date("2026-12-15T10:00:00Z"),
      ourCompany: EMPTY_PARTY,
      haulier: EMPTY_PARTY,
      paymentDays: 30,
      trip: { ref: "LCZ2026000001", plannedPickupDate: "2026-12-17", tractorPlate: "", trailerPlate: "", driverName: "", driverPhone: "", buy: null },
      vehicle: null,
      consignment: { ref: "TCZ1", jobNumber: "CZ1", pickup: stop(), delivery: stop(), load: load(), promisedDate: "2026-12-18", serviceLevel: "D2" },
      pickupPin: null,
      podLink: null,
    });
    expect(doc.pickup.windowText).toBe("17. 12. 2026");
    expect(doc.delivery.windowText).toBe("do 18. 12. 2026");
  });
});

describe("the CMR's box 4, place and date of taking over", () => {
  const cmr = (plannedPickupDate: string | null) =>
    cmrDoc({ issuedAt: new Date("2026-12-15T10:00:00Z"), carrier: null, plates: "", plannedPickupDate, consignment: { ref: "TCZ1", jobNumber: "CZ1", pickup: stop(), delivery: stop(), load: load(), pickupDate: "2026-12-16", pickupTime: "08:00" } });

  it("a pick-up with no window says the trip's planned day, or the booked day before a trip", () => {
    expect(cmr("2026-12-17").placeOfTakingOver.windowText).toBe("17. 12. 2026, 08:00");
    expect(cmr(null).placeOfTakingOver.windowText).toBe("16. 12. 2026, 08:00");
  });
});
