import dayjs from "dayjs";
import type { ShipmentItem } from "@/hooks/useCustomerShipments";
import type { ShipmentFinancials } from "@/hooks/useCustomerShipmentFinancials";

// The figures of Finance → Profitability, from each job's Costs (as the Shipments tab shows them).
// Tested in profitability.test.ts.

const ISO_MONTH = /^\d{4}-\d{2}/;

export interface MonthBucket {
  // "YYYY-MM", the sort key.
  month: string;
  // "MM.YYYY", as printed on the axis.
  label: string;
  revenue: number;
  cost: number;
  profit: number;
}

// A shipment counts into the month of its ETA; without a usable ETA, into the month it was created.
function shipmentMonth(shipment: ShipmentItem): string {
  const eta = shipment.estimatedArrival ?? "";
  // createdAt is a UTC timestamp; its month is the one on the viewer's calendar.
  return ISO_MONTH.test(eta) ? eta.slice(0, 7) : dayjs(shipment.createdAt).format("YYYY-MM");
}

export function profitability(shipments: readonly ShipmentItem[], figures: readonly ShipmentFinancials[]) {
  const byShipment = new Map(figures.map((f) => [f.shipmentId, f]));
  const buckets = new Map<string, MonthBucket>();
  let cost = 0;
  let profit = 0;
  // Shipments with no figures (a ČNB rate is missing): left out of the charts, and no total is shown.
  let unvalued = 0;
  for (const shipment of shipments) {
    const f = byShipment.get(shipment.id);
    if (!f || f.revenue === null || f.cost === null || f.profit === null) {
      unvalued += 1;
      continue;
    }
    cost += f.cost;
    profit += f.profit;
    const month = shipmentMonth(shipment);
    if (!ISO_MONTH.test(month)) continue;
    const bucket = buckets.get(month) ?? { month, label: `${month.slice(5)}.${month.slice(0, 4)}`, revenue: 0, cost: 0, profit: 0 };
    bucket.revenue += f.revenue;
    bucket.cost += f.cost;
    bucket.profit += f.profit;
    buckets.set(month, bucket);
  }
  return {
    monthly: Array.from(buckets.values()).sort((a, b) => a.month.localeCompare(b.month)),
    totalCost: unvalued ? null : cost,
    avgProfit: unvalued || shipments.length === 0 ? null : profit / shipments.length,
    unvalued,
  };
}
