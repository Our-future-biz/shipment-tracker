import { describe, expect, it } from "vitest";
import { FUEL_CLAUSE, MEASURED_CLAUSE, roadBlock } from "./roadBlock";
import type { SalesQuoteData } from "./types";
import { escapeHtml } from "@/lib/html";

// The road transport on the printed quote (Owl Council 3, S3 · D23).
describe("the road block of a printed quote", () => {
  const road = {
    fromSiteId: null,
    fromPostcode: "11000",
    toSiteId: null,
    toPostcode: "602 00",
    pickupDate: null,
    pickupTime: null,
    scope: "FTL",
    pieces: 0,
    palletPlaces: 33,
    ldm: 13.6,
    weightKg: 24000,
    cbm: 0,
    extras: { adr: false, tailLift: true, avizace: true, timeWindow: false, b2c: false, nonStackable: false, waitingHours: 0, declaredValueCzk: null },
  };
  const rp = { serviceLevel: "D1", serviceLabel: "+1 working day", promisedDate: "2026-12-02", promisedTime: null, promiseNote: "" };
  const dated = { ...road, pickupDate: "2026-12-01" };

  it("says the lane, service, delivery, load and extras, and the two billing rules", () => {
    const html = roadBlock({ road: dated, roadPricing: rp } as unknown as SalesQuoteData);
    expect(html).toContain("<h2>Road transport</h2>");
    expect(html).toContain("110 00<span class=\"arrow\">→</span>602 00");
    expect(html).toContain("Full truck · +1 working day");
    expect(html).toContain("02.12.2026");
    expect(html).toContain("33 pallet places · 13.6 LDM · 24,000 kg");
    expect(html).toContain("Tail lift, Delivery notice");
    expect(html).toContain(escapeHtml(MEASURED_CLAUSE));
    expect(html).toContain(escapeHtml(FUEL_CLAUSE));
  });

  it("prints the fuel clause only when the price list sets fuel by the index (Test Council S12-12)", () => {
    const print = (fuelByIndex?: boolean) => roadBlock({ road: dated, roadPricing: { ...rp, ...(fuelByIndex === undefined ? {} : { fuelByIndex }) } } as unknown as SalesQuoteData);
    expect(print(false)).not.toContain(escapeHtml(FUEL_CLAUSE));
    expect(print(false)).toContain(escapeHtml(MEASURED_CLAUSE));
    expect(print(true)).toContain(escapeHtml(FUEL_CLAUSE));
    // A quote priced before this was recorded prints it, as before.
    expect(print()).toContain(escapeHtml(FUEL_CLAUSE));
  });

  it("says the level from the pick-up day, not a date, when the quote has no pick-up date (Test Council S12-12)", () => {
    const html = roadBlock({ road, roadPricing: rp } as unknown as SalesQuoteData);
    expect(html).toContain("<span>Delivery</span>The next working day after pick-up");
    expect(html).not.toContain("02.12.2026");
    const express = roadBlock({ road, roadPricing: { ...rp, serviceLevel: "EXP_1000", serviceLabel: "Express by 10:00", promisedTime: "10:00" } } as unknown as SalesQuoteData);
    expect(express).toContain("Express by 10:00, counted from the pick-up day, by 10:00");
  });

  it("is left out of a quote not priced from the trucking tariffs", () => {
    expect(roadBlock({ road } as unknown as SalesQuoteData)).toBe("");
    expect(roadBlock({} as SalesQuoteData)).toBe("");
  });
});
