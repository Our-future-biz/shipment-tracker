import { and, count, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db } from "../db/db";
import { shipmentTable } from "../schemas/shipment.schema";

// What the master jobs list needs of the houses of many master jobs at once (mock test council n31, n32): the
// Load Types and Freight Modes on them, so a plain MCZ is judged by all its houses - not only the shipments a
// page has loaded - and a master job with no Freight Mode is named by its houses' mode. The houses are the
// live shipments linked to it, as the link rule reads them (repositories/shipment.repository findByMasterJobId);
// each with its status, as a cancelled one's mode never names the master job (lib/masterJobKind masterJobMode).

interface HouseKindRow {
  loadType: string;
  freightMode: string;
  tradeDirection: string;
  status: string;
}

class MasterJobHouseKindsRepository {
  /** Per master job among `masterJobIds`, the Load Types, Freight Modes, Trade Directions and statuses of its live houses, as stored (blanks included). */
  async ofMasterJobs(masterJobIds: readonly string[], companyId: string): Promise<Map<string, HouseKindRow[]>> {
    if (masterJobIds.length === 0) return new Map();
    const rows = await db
      .selectDistinct({ masterJobId: shipmentTable.masterJobId, loadType: shipmentTable.loadType, freightMode: shipmentTable.freightMode, tradeDirection: shipmentTable.tradeDirection, status: shipmentTable.status })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.masterJobId, [...masterJobIds]), isNull(shipmentTable.deletedAt)));
    const out = new Map<string, HouseKindRow[]>();
    for (const r of rows) {
      if (!r.masterJobId) continue;
      out.set(r.masterJobId, [...(out.get(r.masterJobId) ?? []), { loadType: r.loadType ?? "", freightMode: r.freightMode ?? "", tradeDirection: r.tradeDirection ?? "", status: r.status ?? "" }]);
    }
    return out;
  }

  /**
   * As ofMasterJobs, for every master job of the company at once, each kind with how many shipments are of it: the
   * whole list in one read, without naming thousands of master jobs one by one.
   */
  async ofCompany(companyId: string): Promise<Map<string, (HouseKindRow & { shipments: number })[]>> {
    const rows = await db
      .select({ masterJobId: shipmentTable.masterJobId, loadType: shipmentTable.loadType, freightMode: shipmentTable.freightMode, tradeDirection: shipmentTable.tradeDirection, status: shipmentTable.status, shipments: count() })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), isNotNull(shipmentTable.masterJobId), isNull(shipmentTable.deletedAt)))
      .groupBy(shipmentTable.masterJobId, shipmentTable.loadType, shipmentTable.freightMode, shipmentTable.tradeDirection, shipmentTable.status);
    const out = new Map<string, (HouseKindRow & { shipments: number })[]>();
    for (const r of rows) {
      if (!r.masterJobId) continue;
      const kind = { loadType: r.loadType ?? "", freightMode: r.freightMode ?? "", tradeDirection: r.tradeDirection ?? "", status: r.status ?? "", shipments: Number(r.shipments) };
      const kinds = out.get(r.masterJobId);
      if (kinds) kinds.push(kind);
      else out.set(r.masterJobId, [kind]);
    }
    return out;
  }
}

export const masterJobHouseKindsRepository = new MasterJobHouseKindsRepository();
