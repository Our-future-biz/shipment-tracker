import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, inTx, type Tx } from "../db/db";
import { truckingConsignmentTable, truckingTripTable } from "../schemas/truckingConsignment.schema";

const c = truckingConsignmentTable;
const t = truckingTripTable;

// The Customer Database names Trucking keeps next to their ids, so its lists can be searched and
// exported as text: a consignment's customer and a trip's haulier. They are rewritten by id when
// the name changes there, only where they differ (a message delivered twice changes nothing).
// The version is not bumped: a rename is no edit, so a form open meanwhile still saves.

/**
 * Reads the name to write from the Customer Database - always outside the rename's transaction (see
 * renameCustomer). null or blank leaves the copies as they are.
 */
export type CurrentName = () => Promise<string | null>;

/** A rename writes again while the name it read is no longer the current one, at most this many times. */
const RENAME_ROUNDS = 3;

/** How many consignments (as customer) and trips (as haulier) a rename changed. */
export interface RenameCounts {
  consignments: number;
  trips: number;
}

/** Where a copied name is kept (also the `field` of the backfill's unmatched names). */
export type CopiedNameField = "consignment.customerName" | "trip.haulierName";

/** One name as stored for one id, and how many live rows hold it. */
export interface StoredName {
  field: CopiedNameField;
  id: string;
  name: string;
  count: number;
}

class CustomerLinksRepository {
  /**
   * A change event's rename: the customer's name as read by `currentName` goes to its consignments
   * and trips, in one transaction. The name is read from the Customer Database OUTSIDE that transaction
   * (Review 4, B lock minor 2: no other service is called while a transaction is open, and it runs under
   * inTx like every other, so a deadlock is answered plainly and the event is delivered again). Renames of
   * one customer still take turns to write, and each reads the name again once it has written: when the
   * name moved on meanwhile - a rename that read an older name wrote after one that read the newer - it
   * writes once more. A late or repeated event so leaves the current name.
   */
  async renameCustomer(companyId: string, customerId: string, currentName: CurrentName): Promise<RenameCounts> {
    const total: RenameCounts = { consignments: 0, trips: 0 };
    let name = (await currentName())?.trim();
    for (let round = 0; round < RENAME_ROUNDS && name; round++) {
      const writing = name;
      const done = await inTx(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`trucking-customer-rename:${companyId}:${customerId}`}))`);
        return {
          consignments: await this.renameConsignmentCustomer(tx, companyId, customerId, writing),
          trips: await this.renameTripHaulier(tx, companyId, customerId, writing),
        };
      });
      total.consignments += done.consignments;
      total.trips += done.trips;
      // A copy is never blanked out: a name gone meanwhile leaves what was written.
      const now = (await currentName())?.trim();
      if (!now || now === writing) break;
      name = now;
    }
    return total;
  }

  /** Writes the customer's name on its live consignments (cancelled ones too); answers how many changed. */
  async renameConsignmentCustomer(writer: Tx | typeof db, companyId: string, customerId: string, name: string): Promise<number> {
    // The rows are taken in id order, as every other transaction takes consignments (the one lock order,
    // services/lockOrder.ts; Test Council S13-01): a plain UPDATE of many rows locks them in whatever order it finds them.
    const inOrder = writer
      .select({ id: c.id })
      .from(c)
      .where(and(eq(c.companyId, companyId), eq(c.customerId, customerId), isNull(c.deletedAt), ne(c.customerName, name)))
      .orderBy(c.id)
      .for("update");
    const rows = await writer.update(c).set({ customerName: name, updatedAt: new Date() }).where(inArray(c.id, inOrder)).returning({ id: c.id });
    return rows.length;
  }

  /** Writes the haulier's name on its live trips (cancelled ones too); answers how many changed. */
  async renameTripHaulier(writer: Tx | typeof db, companyId: string, haulierId: string, name: string): Promise<number> {
    // In id order too, after the consignments (services/lockOrder.ts).
    const inOrder = writer
      .select({ id: t.id })
      .from(t)
      .where(and(eq(t.companyId, companyId), eq(t.haulierCustomerId, haulierId), isNull(t.deletedAt), ne(t.haulierName, name)))
      .orderBy(t.id)
      .for("update");
    const rows = await writer.update(t).set({ haulierName: name, updatedAt: new Date() }).where(inArray(t.id, inOrder)).returning({ id: t.id });
    return rows.length;
  }

  /** Every copied name of the company's live consignments and trips, by id (the backfill). */
  async storedNames(companyId: string): Promise<StoredName[]> {
    const count = sql<number>`count(*)::int`;
    const [consignments, trips] = await Promise.all([
      db
        .select({ id: c.customerId, name: c.customerName, count })
        .from(c)
        .where(and(eq(c.companyId, companyId), isNull(c.deletedAt)))
        .groupBy(c.customerId, c.customerName),
      db
        .select({ id: t.haulierCustomerId, name: t.haulierName, count })
        .from(t)
        .where(and(eq(t.companyId, companyId), isNull(t.deletedAt)))
        .groupBy(t.haulierCustomerId, t.haulierName),
    ]);
    return [
      ...consignments.map((r) => ({ field: "consignment.customerName" as const, ...r })),
      ...trips.map((r) => ({ field: "trip.haulierName" as const, ...r })),
    ];
  }
}

export const customerLinksRepository = new CustomerLinksRepository();
