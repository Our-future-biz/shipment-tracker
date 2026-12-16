import { describe, expect, it } from "vitest";
import { pickupHref, positionRemeasurementHref, remeasurementHref, warehouseReleaseHref } from "./warehouseLinks";

describe("links into Warehouse that Shipments, Trucking and Warehouse itself use", () => {
  it("sends Ask a manager to release to the shipment's Remeasurement / Release in Warehouse", () => {
    expect(warehouseReleaseHref("abc")).toBe("/warehouse-concept?tab=remeasurement&shipment=abc");
  });

  it("opens a shipment's or a position's Remeasurement / Release", () => {
    expect(remeasurementHref("abc")).toBe("/warehouse-concept?tab=remeasurement&shipment=abc");
    expect(positionRemeasurementHref("t 1")).toBe("/warehouse-concept?tab=remeasurement&position=t%201");
  });

  it("opens the job's Warehouse tab on its Pick-up", () => {
    expect(pickupHref("5519a0c2-0000-4000-8000-000000000001")).toBe("/shipments/5519a0c2-0000-4000-8000-000000000001?tab=warehouse&sub=pickup");
  });
});
