import { isUuid } from "../../../lib/uuid";
import { shipmentRepository } from "../repositories/shipment.repository";
import type { WarehouseDueInShipment } from "../interfaces/interfaces";
import type { ShipmentRecord } from "../schemas/shipment.schema";
import { cutoffPassed } from "../lib/coLoadingSailing";
import { rightNow } from "../lib/coLoadingClock";

export const DUE_IN_MAX = 500;

const trimmed = (n: string | null): string => (n === null ? "" : String(Number(n)));

/** The cargo the shipment declares, as one short line. */
export function cargoSummary(s: Pick<ShipmentRecord, "pcs" | "typeOfPackages" | "totalWeightTons" | "totalVolumeCbm">): string {
  const pieces = [s.pcs.trim(), s.typeOfPackages.trim()].filter(Boolean).join(" ");
  const weight = s.totalWeightTons === null ? "" : `${trimmed(s.totalWeightTons)} t`;
  const volume = s.totalVolumeCbm === null ? "" : `${trimmed(s.totalVolumeCbm)} m³`;
  return [pieces, weight, volume].filter(Boolean).join(" · ");
}

/** The company's jobs due at the warehouse, the earliest due first, at most `limit` (default and cap 500), from `offset`; `truncated` when more follow. */
export async function warehouseDueIn(companyId: string, limit?: number, offset?: number): Promise<{ shipments: WarehouseDueInShipment[]; truncated: boolean }> {
  // What is not an id names no company, and is kept from SQL.
  if (!isUuid(companyId)) return { shipments: [], truncated: false };
  const cap = Math.min(Math.max(Math.floor(limit ?? DUE_IN_MAX), 1), DUE_IN_MAX);
  const now = rightNow();
  const rows = await shipmentRepository.dueInForCompany(companyId, cap + 1, Math.max(Math.floor(offset ?? 0), 0));
  return {
    truncated: rows.length > cap,
    shipments: rows.slice(0, cap).map(({ shipment: r, sailing }) => ({
      shipmentId: r.id,
      jobNumber: r.jobNumber,
      customerName: r.customer,
      etaWarehouse: r.etaWarehouse ?? "",
      ...(sailing ? { sailing: { name: [sailing.vessel, sailing.voyage].filter(Boolean).join(" "), hub: sailing.hub, cutoffDate: sailing.cutoffDate, cutoffTime: sailing.cutoffTime, late: cutoffPassed(sailing, now) } } : {}),
      status: r.status,
      dimensionsSummary: cargoSummary(r),
    })),
  };
}
