import { describe, expect, it } from "vitest";
import { quoteMissesShipment } from "./useSalesQuote";

// The header of a shipment tells its quote about it by itself when this says so (SA30-4762).
describe("a quote that does not know the shipment naming it", () => {
  const upToDate = { isFetching: false, saving: false, isError: false };

  it("is one without a shipment, read after everything was saved", () => {
    expect(quoteMissesShipment({ shipmentId: null }, upToDate)).toBe(true);
    expect(quoteMissesShipment({ shipmentId: "s1" }, upToDate)).toBe(false);
    expect(quoteMissesShipment(undefined, upToDate)).toBe(false);
  });

  it("is not judged from a copy that is being read again, from before a write, or could not be read", () => {
    expect(quoteMissesShipment({ shipmentId: null }, { ...upToDate, isFetching: true })).toBe(false);
    expect(quoteMissesShipment({ shipmentId: null }, { ...upToDate, saving: true })).toBe(false);
    expect(quoteMissesShipment({ shipmentId: null }, { ...upToDate, isError: true })).toBe(false);
  });
});
