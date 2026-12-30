import { and, eq, inArray, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { db } from "../db/db";
import { coLoadingSailingTable } from "../schemas/coLoadingSailing.schema";
import { containerTable } from "../schemas/container.schema";
import { masterJobContainerTable } from "../schemas/masterJobContainer.schema";
import { shipmentTable } from "../schemas/shipment.schema";

// What the state and the marks of master jobs are worked out from (lib/masterJobState): their shipments, their
// containers' numbers and the Co-Loading sailing each belongs to. Of the whole company at once for the list, so
// thousands of master jobs are not named one by one, or of the master jobs named.

/** The master jobs asked about, on a column that holds a master job's id; every one of the company when `ids` is left out. */
const ofThese = (column: PgColumn, ids: readonly string[] | undefined): SQL => (ids ? inArray(column, [...ids]) : isNotNull(column));

class MasterJobStateRepository {
  /** The live shipments on the master jobs, cancelled ones too (they stay linked). */
  async houses(companyId: string, ids?: readonly string[]) {
    if (ids?.length === 0) return [];
    const s = shipmentTable;
    const rows = await db
      .select({
        id: s.id,
        masterJobId: s.masterJobId,
        jobNumber: s.jobNumber,
        loadType: s.loadType,
        status: s.status,
        invoicingStatus: s.invoicingStatus,
        tradeDirection: s.tradeDirection,
        freightMode: s.freightMode,
        department: s.department,
        estimatedArrival: s.estimatedArrival,
        actualArrival: s.actualArrival,
        actualDeliveryDate: s.actualDeliveryDate,
        warehouseReceivedDate: s.warehouseReceivedDate,
        mrn: s.mrn,
        customsDeadline: s.customsDeadline,
        customsProcedure: s.customsProcedure,
        vgm: s.vgm,
        ams: s.ams,
        isf: s.isf,
      })
      .from(s)
      .where(and(eq(s.companyId, companyId), ofThese(s.masterJobId, ids), isNull(s.deletedAt)))
      .orderBy(s.jobNumber);
    return rows.map((r) => ({ ...r, masterJobId: r.masterJobId! }));
  }

  /** The containers on the master jobs themselves, "" for one without a number yet. */
  async ownContainers(companyId: string, ids?: readonly string[]) {
    if (ids?.length === 0) return [];
    const c = masterJobContainerTable;
    return db
      .select({ masterJobId: c.masterJobId, containerNumber: c.containerNumber })
      .from(c)
      .where(and(eq(c.companyId, companyId), ofThese(c.masterJobId, ids), isNull(c.deletedAt)))
      .orderBy(c.masterJobId, c.position);
  }

  /** The containers on the master jobs' live shipments, each with its shipment. */
  async houseContainers(companyId: string, ids?: readonly string[]) {
    if (ids?.length === 0) return [];
    const c = containerTable;
    const s = shipmentTable;
    const rows = await db
      .select({ masterJobId: s.masterJobId, shipmentId: c.shipmentId, containerNumber: c.containerNumber })
      .from(c)
      .innerJoin(s, and(eq(s.id, c.shipmentId), eq(s.companyId, c.companyId)))
      .where(and(eq(c.companyId, companyId), isNull(c.deletedAt), ofThese(s.masterJobId, ids), isNull(s.deletedAt)));
    return rows.map((r) => ({ ...r, masterJobId: r.masterJobId! }));
  }

  /** The live Co-Loading sailing each master job belongs to; a master job belongs to one. */
  async sailings(companyId: string, ids?: readonly string[]) {
    if (ids?.length === 0) return [];
    const t = coLoadingSailingTable;
    const rows = await db
      .select({ masterJobId: t.masterJobId, id: t.id, serviceId: t.serviceId, name: sql<string>`btrim(concat_ws(' ', ${t.vessel}, ${t.voyage}))` })
      .from(t)
      .where(and(eq(t.companyId, companyId), ofThese(t.masterJobId, ids), isNull(t.deletedAt)));
    return rows.map((r) => ({ ...r, masterJobId: r.masterJobId! }));
  }
}

export const masterJobStateRepository = new MasterJobStateRepository();
