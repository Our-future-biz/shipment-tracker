import { and, asc, eq, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { db, type Tx } from "../db/db";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { INVOICED_STATUS } from "../lib/jobNumber";
import { masterJobHistoryRepository } from "./masterJobHistory.repository";
import { masterJobTable, type MasterJobAbsenceCover, type MasterJobRecord } from "../schemas/masterJob.schema";
import { shipmentTable } from "../schemas/shipment.schema";

const m = masterJobTable;
const s = shipmentTable;

// Who a person field names, as repositories/shipmentAbsenceCover.repository reads a shipment's.
const personEmailOf = (column: PgColumn): SQL => sql`lower(btrim(split_part(${column}, ' — ', 1)))`;

type Covered = Pick<MasterJobRecord, "id" | "personInCharge" | "holidayCover"> & { cover: MasterJobAbsenceCover; active: boolean };

/** The Holiday Cover the app sets on the master jobs of a user who is away (services/absenceCover.service). */
class MasterJobAbsenceCoverRepository {
  private record(tx: Tx, companyId: string, masterJobId: string, oldValue: string | null, newValue: string | null): Promise<void> {
    return masterJobHistoryRepository.add(tx, { companyId, masterJobId, userId: null }, [{ field: "holidayCover", oldValue, newValue }]);
  }

  /** The companies with a master job whose cover the app set: looked at even when auth tells of no absence of theirs. */
  async companiesWithCover(): Promise<string[]> {
    const rows = await db.selectDistinct({ companyId: m.companyId }).from(m).where(and(isNotNull(m.absenceCover), isNull(m.deletedAt)));
    return rows.map((r) => r.companyId);
  }

  // The company's master jobs somebody still works on: those not Done (lib/masterJobState) - with a shipment neither invoiced nor cancelled, with cancelled ones only, or with none yet.
  private async activeIds(companyId: string, where: SQL | undefined): Promise<string[]> {
    const rows = await db
      .select({
        id: m.id,
        going: sql<number>`count(${s.id}) FILTER (WHERE ${s.status} IS DISTINCT FROM ${CANCELLED_STATUS})::int`,
        active: sql<number>`count(${s.id}) FILTER (WHERE ${s.invoicingStatus} IS DISTINCT FROM ${INVOICED_STATUS} AND ${s.status} IS DISTINCT FROM ${CANCELLED_STATUS})::int`,
      })
      .from(m)
      .leftJoin(s, and(eq(s.masterJobId, m.id), eq(s.companyId, companyId), isNull(s.deletedAt)))
      .where(and(eq(m.companyId, companyId), isNull(m.deletedAt), where))
      .groupBy(m.id);
    return rows.filter((r) => r.going === 0 || r.active > 0).map((r) => r.id);
  }

  /** The company's master jobs the app set a cover on. */
  async coveredOf(companyId: string): Promise<Covered[]> {
    const rows = await db
      .select({ id: m.id, personInCharge: m.personInCharge, holidayCover: m.holidayCover, cover: m.absenceCover })
      .from(m)
      .where(and(eq(m.companyId, companyId), isNotNull(m.absenceCover), isNull(m.deletedAt)))
      .orderBy(asc(m.createdAt));
    if (!rows.length) return [];
    const active = new Set(await this.activeIds(companyId, isNotNull(m.absenceCover)));
    return rows.map((r) => ({ ...r, cover: r.cover!, active: active.has(r.id) }));
  }

  /**
   * Sets the cover on the company's active master jobs whose Handled By is the absent user and that have no Holiday
   * Cover - but one it was set on before (absence_cover): its empty cover is somebody's doing, and stands. How many.
   */
  async setFor(companyId: string, cover: MasterJobAbsenceCover): Promise<number> {
    const uncovered = and(isNull(m.absenceCover), sql`${personEmailOf(m.personInCharge)} = ${cover.absentEmail}`, sql`${personEmailOf(m.holidayCover)} = ''`);
    let set = 0;
    for (const id of await this.activeIds(companyId, uncovered)) {
      const done = await db.transaction(async (tx) => {
        const rows = await tx
          .update(m)
          .set({ holidayCover: cover.coverEmail, absenceCover: cover, updatedAt: new Date() })
          .where(and(eq(m.companyId, companyId), eq(m.id, id), isNull(m.deletedAt), uncovered))
          .returning({ id: m.id });
        if (rows.length > 0) await this.record(tx, companyId, id, null, cover.coverEmail);
        return rows.length;
      });
      set += done;
    }
    return set;
  }

  /** The absence went over into the user's next one, which names the same cover: the master job keeps it. */
  async moveTo(companyId: string, id: string, cover: MasterJobAbsenceCover): Promise<void> {
    await db.update(m).set({ absenceCover: cover }).where(and(eq(m.companyId, companyId), eq(m.id, id), isNotNull(m.absenceCover)));
  }

  /** The absence is over: the cover comes off where the master job still holds it. True when it did. */
  async clear(companyId: string, id: string, coverEmail: string): Promise<boolean> {
    const one = and(eq(m.companyId, companyId), eq(m.id, id), isNotNull(m.absenceCover));
    const cleared = await db.transaction(async (tx) => {
      const rows = await tx
        .update(m)
        .set({ holidayCover: "", absenceCover: null, updatedAt: new Date() })
        .where(and(one, sql`${personEmailOf(m.holidayCover)} = ${coverEmail}`))
        .returning({ id: m.id });
      if (rows.length > 0) await this.record(tx, companyId, id, coverEmail, null);
      return rows;
    });
    if (cleared.length > 0) return true;
    await db.update(m).set({ absenceCover: null }).where(one);
    return false;
  }

  /** The cover stays for good and is nobody's to clear any more (a leaver's, on a master job no longer worked on). */
  async forget(companyId: string, id: string): Promise<void> {
    await db.update(m).set({ absenceCover: null }).where(and(eq(m.companyId, companyId), eq(m.id, id)));
  }
}

export const masterJobAbsenceCoverRepository = new MasterJobAbsenceCoverRepository();
