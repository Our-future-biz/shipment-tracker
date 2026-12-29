import { eq, and, inArray, isNull, lt, desc, sql } from "drizzle-orm";
import { TenantRepository } from "../../../lib/db/repository";
import { db } from "../db/db";
import { shipmentNoteTable, type NewShipmentNoteRecord, type ShipmentNoteRecord } from "../schemas/shipmentNote.schema";

/** What a change of a note may set: its text, and whether (and by whom) it is done. */
export type NoteChange = Partial<Pick<NewShipmentNoteRecord, "text" | "details" | "dueDate" | "doneAt" | "doneById" | "pinned" | "pinnedAt">>;

/** A to-do's words as a person saw them before changing them ("" for none). */
export type NoteSeen = Partial<Record<"text" | "details" | "dueDate", string>>;

const SEEN_COLUMN = { text: shipmentNoteTable.text, details: shipmentNoteTable.details, dueDate: shipmentNoteTable.dueDate } as const;

/** Each changed word still as it was seen, or already what is being written (the same save sent twice). */
const stillAsSeen = (seen: NoteSeen, change: NoteChange) =>
  (Object.keys(SEEN_COLUMN) as (keyof typeof SEEN_COLUMN)[])
    .filter((field) => field in change && seen[field] !== undefined)
    .map((field) => sql`COALESCE(${SEEN_COLUMN[field]}::text, '') IN (${seen[field]}, ${change[field] ?? ""})`);

const noteOf = (id: string, shipmentId: string, companyId: string) =>
  and(
    eq(shipmentNoteTable.id, id),
    eq(shipmentNoteTable.shipmentId, shipmentId),
    eq(shipmentNoteTable.companyId, companyId),
    isNull(shipmentNoteTable.deletedAt),
  );

class ShipmentNoteRepository extends TenantRepository<typeof shipmentNoteTable> {
  constructor() {
    super(db, shipmentNoteTable, "shipment_note");
  }

  /** The shipment's to-dos: open before done, starred first (the latest starred on top), then newest first. */
  async listByShipmentId(shipmentId: string, companyId: string): Promise<ShipmentNoteRecord[]> {
    return this.db
      .select()
      .from(shipmentNoteTable)
      .where(and(eq(shipmentNoteTable.companyId, companyId), eq(shipmentNoteTable.shipmentId, shipmentId), isNull(shipmentNoteTable.deletedAt)))
      .orderBy(sql`${shipmentNoteTable.doneAt} IS NOT NULL`, desc(shipmentNoteTable.pinned), sql`${shipmentNoteTable.pinnedAt} DESC NULLS LAST`, desc(shipmentNoteTable.createdAt));
  }

  /**
   * A to-do ticked off that already was (by somebody else at the same moment, or from a page not
   * reloaded since) keeps who ticked it and when: the first tick stands. With `seen`, only while the
   * words it changes are still those: null otherwise, as for a to-do that is not there.
   */
  async updateNote(id: string, shipmentId: string, companyId: string, change: NoteChange, seen: NoteSeen = {}): Promise<ShipmentNoteRecord | null> {
    const { doneAt, doneById, ...rest } = change;
    const ticked =
      doneAt instanceof Date
        ? {
            doneAt: sql`COALESCE(${shipmentNoteTable.doneAt}, ${doneAt})`,
            doneById: sql`CASE WHEN ${shipmentNoteTable.doneAt} IS NULL THEN ${doneById ?? null}::uuid ELSE ${shipmentNoteTable.doneById} END`,
          }
        : { ...("doneAt" in change ? { doneAt } : {}), ...("doneById" in change ? { doneById } : {}) };
    const [row] = await this.db
      .update(shipmentNoteTable)
      .set({ ...rest, ...ticked, updatedAt: new Date() })
      .where(and(noteOf(id, shipmentId, companyId), ...stillAsSeen(seen, change)))
      .returning();
    return row ?? null;
  }

  /** A live to-do of the shipment; null when there is none. */
  async getNote(id: string, shipmentId: string, companyId: string): Promise<ShipmentNoteRecord | null> {
    const [row] = await this.db.select().from(shipmentNoteTable).where(noteOf(id, shipmentId, companyId)).limit(1);
    return row ?? null;
  }

  /**
   * The open to-dos of these shipments whose day has passed (due before `today`, not ticked off,
   * not deleted): one query, for Shipments → Managers' "To-do late" (lib/managersCockpitTeam).
   */
  async lateByShipmentIds(shipmentIds: readonly string[], companyId: string, today: string): Promise<{ shipmentId: string; text: string; dueDate: string }[]> {
    if (shipmentIds.length === 0) return [];
    const rows = await this.db
      .select({ shipmentId: shipmentNoteTable.shipmentId, text: shipmentNoteTable.text, dueDate: shipmentNoteTable.dueDate })
      .from(shipmentNoteTable)
      .where(and(
        eq(shipmentNoteTable.companyId, companyId),
        inArray(shipmentNoteTable.shipmentId, [...shipmentIds]),
        lt(shipmentNoteTable.dueDate, today),
        isNull(shipmentNoteTable.doneAt),
        isNull(shipmentNoteTable.deletedAt),
      ));
    // A day that is before today is a day: the comparison leaves out the to-dos with none.
    return rows.flatMap((r) => (r.dueDate ? [{ shipmentId: r.shipmentId, text: r.text, dueDate: r.dueDate }] : []));
  }

  /** Whether a note was deleted. */
  async deleteNote(id: string, shipmentId: string, companyId: string): Promise<boolean> {
    const rows = await this.db
      .update(shipmentNoteTable)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(noteOf(id, shipmentId, companyId))
      .returning({ id: shipmentNoteTable.id });
    return rows.length > 0;
  }
}

export const shipmentNoteRepository = new ShipmentNoteRepository();
