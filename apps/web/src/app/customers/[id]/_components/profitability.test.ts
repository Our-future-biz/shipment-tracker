import { describe, expect, it } from "vitest";
import type { ShipmentItem } from "@/hooks/useCustomerShipments";
import type { ShipmentFinancials } from "@/hooks/useCustomerShipmentFinancials";
import { profitability } from "./profitability";

const shipment = (id: string, estimatedArrival: string) => ({ id, estimatedArrival, createdAt: "2026-12-10T10:00:00Z" }) as ShipmentItem;
const figures = (shipmentId: string, revenue: number | null, cost: number | null) =>
  ({ shipmentId, revenue, cost, profit: revenue === null || cost === null ? null : revenue - cost }) as ShipmentFinancials;

describe("profitability", () => {
  it("sums by ETA month, or the creation month without an ETA, with a loss kept negative", () => {
    const result = profitability(
      [shipment("a", "2026-10-15"), shipment("b", "")],
      [figures("a", 1000, 800), figures("b", 500, 600)],
    );
    expect(result.monthly.map((m) => [m.label, m.revenue, m.cost, m.profit])).toEqual([
      ["10.2026", 1000, 800, 200],
      ["12.2026", 500, 600, -100],
    ]);
    expect(result.totalCost).toBe(1400);
    expect(result.avgProfit).toBe(50);
  });

  it("shows no total when a shipment cannot be valued", () => {
    const result = profitability([shipment("a", "2026-10-15"), shipment("b", "")], [figures("a", 1000, 800), figures("b", null, null)]);
    expect(result).toMatchObject({ totalCost: null, avgProfit: null, unvalued: 1 });
    expect(result.monthly).toHaveLength(1);
  });

  it("has no average without shipments", () => {
    expect(profitability([], [])).toMatchObject({ totalCost: 0, avgProfit: null, monthly: [] });
  });
});
