import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "../db/db";
import { warehouseStockCountTable as sc, warehouseStockLineTable as sl, warehouseStockMovementTable, type StockCountLine, type WarehouseStockCountRecord } from "../schemas/warehouseStock.schema";
import { CLOSED_LINE_STATUSES } from "./warehouseStock.repository";

const live = (companyId: string) => and(eq(sc.companyId, companyId), isNull(sc.deletedAt));

/** A place a finished count writes: the line, the place it was recorded at when scanned, and where it was found. */
export interface PlaceCorrection {
  lineId: string;
  job: string;
  recordedLocation: string;
  foundLocation: string;
}

class StockCountRepository {
  async get(id: string, companyId: string): Promise<WarehouseStockCountRecord | null> {
    const [row] = await db.select().from(sc).where(and(live(companyId), eq(sc.id, id)));
    return row ?? null;
  }

  /** The zone's count still open, if any. */
  async openForZone(companyId: string, zone: string): Promise<WarehouseStockCountRecord | null> {
    const [row] = await db.select().from(sc).where(and(live(companyId), eq(sc.zone, zone), isNull(sc.finishedAt)));
    return row ?? null;
  }

  /** Starts a count of the zone, or - one being open already (also one started at the same moment) - gives that one. */
  async start(values: typeof sc.$inferInsert): Promise<WarehouseStockCountRecord> {
    const [row] = await db.insert(sc).values(values).onConflictDoNothing().returning();
    if (row) return row;
    const open = await this.openForZone(values.companyId, values.zone ?? "");
    if (!open) throw new Error("stock count: neither started nor open");
    return open;
  }

  /** The company's counts, the newest first. */
  async recent(companyId: string, limit: number): Promise<WarehouseStockCountRecord[]> {
    return db.select().from(sc).where(live(companyId)).orderBy(desc(sc.createdAt)).limit(limit);
  }

  /**
   * Keeps a scan on the open count: the count's row is locked, `change` makes its new lines from the
   * stored ones. Null when the count is gone or finished meanwhile.
   */
  async scan(id: string, companyId: string, change: (lines: StockCountLine[]) => StockCountLine[]): Promise<WarehouseStockCountRecord | null> {
    return db.transaction(async (tx) => {
      const [cur] = await tx.select().from(sc).where(and(live(companyId), eq(sc.id, id), isNull(sc.finishedAt))).for("update");
      if (!cur) return null;
      const [row] = await tx.update(sc).set({ lines: change(cur.lines), updatedAt: new Date() }).where(and(eq(sc.id, id), eq(sc.companyId, companyId))).returning();
      return row ?? null;
    });
  }

  /**
   * Finishes the count and writes the places found: each line still on hand and still at the place
   * recorded when it was scanned gets the place it was found in, with a Transfer movement saying so.
   * A line moved or closed meanwhile is left as it is. Null when the count is gone or finished meanwhile.
   */
  async finish(
    id: string,
    companyId: string,
    by: { id: string; name: string },
    places: (row: WarehouseStockCountRecord) => PlaceCorrection[],
    at: string,
  ): Promise<WarehouseStockCountRecord | null> {
    return db.transaction(async (tx) => {
      const [cur] = await tx.select().from(sc).where(and(live(companyId), eq(sc.id, id), isNull(sc.finishedAt))).for("update");
      if (!cur) return null;
      let corrected = 0;
      for (const p of places(cur)) {
        const [line] = await tx
          .update(sl)
          .set({ location: p.foundLocation, updatedAt: new Date() })
          .where(
            and(
              eq(sl.id, p.lineId),
              eq(sl.companyId, companyId),
              isNull(sl.deletedAt),
              isNull(sl.closedAt),
              sql`${sl.status} NOT IN (${sql.join(CLOSED_LINE_STATUSES.map((s) => sql`${s}`), sql`, `)})`,
              sql`upper(regexp_replace(${sl.location}, '\\s+', '', 'g')) = upper(regexp_replace(${p.recordedLocation}, '\\s+', '', 'g'))`,
            ),
          )
          .returning();
        if (!line) continue;
        corrected++;
        await tx.insert(warehouseStockMovementTable).values({
          companyId,
          at,
          type: "Transfer",
          job: line.job,
          pieces: line.pieces,
          fromLocation: p.recordedLocation,
          toLocation: p.foundLocation,
          userName: by.name,
          reference: `Stock count${cur.zone ? ` of zone ${cur.zone}` : ""}`,
          movementId: line.movementId,
          taskId: line.taskId,
          source: "manual",
        });
      }
      const [row] = await tx
        .update(sc)
        .set({ finishedAt: new Date(), finishedBy: by.name, placesCorrected: corrected, updatedAt: new Date() })
        .where(and(eq(sc.id, id), eq(sc.companyId, companyId)))
        .returning();
      return row ?? null;
    });
  }
}

export const stockCountRepository = new StockCountRepository();
