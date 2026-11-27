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
  const rp = { serviceLabel: "+1 working day", promisedDate: "2026-12-02", promisedTime: null, promiseNote: "" };

  it("says the lane, service, delivery, load and extras, and the two billing rules", () => {
    const html = roadBlock({ road, roadPricing: rp } as unknown as SalesQuoteData);
    expect(html).toContain("<h2>Road transport</h2>");
    expect(html).toContain("110 00<span class=\"arrow\">→</span>602 00");
    expect(html).toContain("Full truck · +1 working day");
    expect(html).toContain("02.12.2026");
    expect(html).toContain("33 pallet places · 13.6 LDM · 24,000 kg");
    expect(html).toContain("Tail lift, Delivery notice");
    expect(html).toContain(escapeHtml(MEASURED_CLAUSE));
    expect(html).toContain(escapeHtml(FUEL_CLAUSE));
  });

  it("is left out of a quote not priced from the trucking tariffs", () => {
    expect(roadBlock({ road } as unknown as SalesQuoteData)).toBe("");
    expect(roadBlock({} as SalesQuoteData)).toBe("");
  });
});
