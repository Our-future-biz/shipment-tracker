import { describe, expect, it } from "vitest";
import { rowHref } from "./rowHref";

describe("where a row's reference leads", () => {
  it("is the shipment's page, with nothing of the list", () => {
    expect(rowHref("/shipments/:id", "s1")).toBe("/shipments/s1");
    expect(rowHref("/customs?open=:id", "s1")).toBe("/customs?open=s1");
  });

  it("keeps the list's search and filters where the shipment opens on the list's own page (SH30-3641)", () => {
    const href = rowHref("/customs?open=:id", "s1", "q=TEST+Alfa&quick=Standard&urgent=1&f.mrn=26CZ");
    expect(href).toBe("/customs?q=TEST+Alfa&quick=Standard&urgent=1&f.mrn=26CZ&open=s1");
    // The way back (CustomsView) drops only the opened shipment.
    const back = new URLSearchParams(href.split("?")[1]);
    back.delete("open");
    expect(back.toString()).toBe("q=TEST+Alfa&quick=Standard&urgent=1&f.mrn=26CZ");
  });
});
