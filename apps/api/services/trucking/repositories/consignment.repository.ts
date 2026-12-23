import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { APIError } from "encore.dev/api";
import type { PgColumn } from "drizzle-orm/pg-core";
import { db, type Tx } from "../db/db";
import { BEFORE_PICKUP } from "../lib/consignmentRules";
import {
  truckingConsignmentTable,
  truckingLegTable,
  truckingRefCounterTable,
  type NewTruckingConsignmentRecord,
  type TruckingConsignmentRecord,
  type TruckingRefSequence,
} from "../schemas/truckingConsignment.schema";
import type { ConsignmentNotice, ConsignmentScope, ConsignmentStatus, StampKind } from "../interfaces/interfaces";
import { formatTruckingRef, MAX_REF_NUMBER } from "../lib/consignmentRules";
import type { LegRealCost } from "../lib/haulierCost";
import { legCostParts } from "./legCost.sql";
import { plainSalesReference } from "../../../lib/salesReference";
import { plainSalesReferenceSql } from "../../../lib/db/salesReferenceSql";
import { JOB_NUMBER_PATTERN, referenceSearchDigits } from "../../../lib/jobNumber";
import { containsAllWords } from "../../../lib/db/textSearch";

const c = truckingConsignmentTable;
const MAX_LIST = 1000;

/** The worklist's filter in the database (Owl Council 3, T4): status, job, FTL or LTL, and the search text. */
export interface WorklistFilter {
  status?: ConsignmentStatus;
  shipmentId?: string;
  customerId?: string;
  scope?: ConsignmentScope;
  search?: string;
}

/**
 * The search in the database: every word typed, in the ref, job number, customer, pick-up and delivery references, cities,
 * postcodes, and the ref or haulier of a live trip it is on; a job number by its digits whatever its
 * letters (CZ00000023 finds CZROAD00000023). Without regard to accents or case, by the app's one
 * shared search (lib/db/textSearch): "Plzen" finds Plzeň, "zelezarny" finds Železárny (Test Council S9-06).
 */
export function searchClause(search: string): SQL | null {
  // The refs and hauliers of its live trips as one text: an FTL's by the trip link, an LTL's by its legs.
  const trips = sql`(
    SELECT string_agg(t.ref || ' ' || t.haulier_name, ' ') FROM trucking_trip t
    WHERE t.company_id = ${c.companyId} AND t.deleted_at IS NULL AND t.cancelled_at IS NULL
      AND (t.id = ${c.tripId} OR t.id IN (SELECT l.trip_id FROM trucking_leg l WHERE l.consignment_id = ${c.id} AND l.deleted_at IS NULL))
  )`;
  const text: (PgColumn | SQL)[] = [
    c.ref,
    c.jobNumber,
    c.customerName,
    sql`${c.pickup}->>'reference'`,
    sql`${c.delivery}->>'reference'`,
    sql`${c.pickup}->>'city'`,
    sql`${c.pickup}->>'postcode'`,
    sql`${c.delivery}->>'city'`,
    sql`${c.delivery}->>'postcode'`,
    trips,
  ];
  const byJobDigits = (word: string) => {
    const digits = referenceSearchDigits(word);
    return digits ? sql`coalesce(substring(${c.jobNumber} from ${JOB_NUMBER_PATTERN}), '') LIKE ${`${digits}%`}` : undefined;
  };
  return containsAllWords(text, search, byJobDigits) ?? null;
}

function worklistClauses(companyId: string, filter: WorklistFilter): SQL[] {
  const clauses = listClauses(companyId, filter);
  const search = searchClause(filter.search ?? "");
  if (search) clauses.push(search);
  return clauses;
}

/** What the worklist is narrowed by in SQL: the company, the status, the job, the customer. */
function listClauses(companyId: string, filter: { status?: ConsignmentStatus; shipmentId?: string; customerId?: string; scope?: ConsignmentScope }): SQL[] {
  const clauses: SQL[] = [eq(c.companyId, companyId), isNull(c.deletedAt)];
  if (filter.status) clauses.push(eq(c.status, filter.status));
  if (filter.shipmentId) clauses.push(eq(c.shipmentId, filter.shipmentId));
  if (filter.customerId) clauses.push(eq(c.customerId, filter.customerId));
  if (filter.scope) clauses.push(eq(c.scope, filter.scope));
  return clauses;
}

/** The columns of each stamp. */
export const STAMP_COLUMNS = {
  confirmed: { at: "confirmedAt", by: "confirmedBy" },
  pickedUp: { at: "pickedUpAt", by: "pickedUpBy" },
  delivered: { at: "deliveredAt", by: "deliveredBy" },
  podReceived: { at: "podReceivedAt", by: "podReceivedBy" },
} as const satisfies Record<StampKind, { at: keyof TruckingConsignmentRecord; by: keyof TruckingConsignmentRecord }>;

/** Columns a write may set (the version is bumped by the repository). */
export type ConsignmentValues = Partial<Omit<NewTruckingConsignmentRecord, "id" | "companyId" | "version" | "createdAt">>;

/** What must still hold for a guarded write to go through. */
export interface ConsignmentGuard {
  /** The version read */
  version?: number;
  /** This stamp is still empty (and the consignment not cancelled) */
  stampEmpty?: StampKind;
  /** This stamp is set */
  stampSet?: StampKind;
  /** Not cancelled, nothing picked up yet and nothing at our warehouse (an LTL consignment the customer brought has no pick-up but a gate-in) */
  beforePickup?: boolean;
  /** On no trip and not cancelled */
  withoutTrip?: boolean;
  /** On this trip */
  tripId?: string;
  /** Not cancelled */
  live?: boolean;
  /** The POD is in and not checked yet (Owl Council 3, R9 · C2), not cancelled */
  podUnchecked?: boolean;
}

function guardSql(g: ConsignmentGuard): SQL[] {
  const out: SQL[] = [];
  if (g.version !== undefined) out.push(eq(c.version, g.version));
  if (g.stampEmpty) out.push(isNull(c[STAMP_COLUMNS[g.stampEmpty].at]), isNull(c.cancelledAt));
  if (g.stampSet) out.push(isNotNull(c[STAMP_COLUMNS[g.stampSet].at]));
  if (g.beforePickup) out.push(isNull(c.cancelledAt), isNull(c.pickedUpAt), isNull(c.gateInAt));
  if (g.withoutTrip) out.push(isNull(c.tripId), isNull(c.cancelledAt));
  if (g.tripId) out.push(eq(c.tripId, g.tripId));
  if (g.live) out.push(isNull(c.cancelledAt));
  if (g.podUnchecked) out.push(isNotNull(c.podReceivedAt), isNull(c.podCheckedAt), isNull(c.cancelledAt));
  return out;
}

class ConsignmentRepository {
  /**
   * The next TCZ / LCZ reference of the company for the Prague year. The counter row is bumped in
   * one statement and stays locked until the caller's transaction ends, so a parallel create
   * waits and gets the next number, and a rolled-back create gives its number back.
   */
  async allocateRef(tx: Tx, companyId: string, sequence: Exclude<TruckingRefSequence, "ICZ">, year: number): Promise<string> {
    const res = await tx.execute<{ last: number }>(sql`
      INSERT INTO ${truckingRefCounterTable} (company_id, sequence, year, last) VALUES (${companyId}, ${sequence}, ${year}, 1)
      ON CONFLICT (company_id, sequence, year) DO UPDATE SET last = ${truckingRefCounterTable}.last + 1, updated_at = now()
      RETURNING last`);
    const n = Number(res.rows[0]!.last);
    if (n > MAX_REF_NUMBER) throw APIError.resourceExhausted(`${sequence} references for ${year} are used up`);
    return formatTruckingRef(sequence, year, n);
  }

  async insert(tx: Tx, values: NewTruckingConsignmentRecord): Promise<TruckingConsignmentRecord> {
    const [row] = await tx.insert(c).values(values).returning();
    return row!;
  }

  async find(companyId: string, id: string, reader: Tx | typeof db = db): Promise<TruckingConsignmentRecord | null> {
    const [row] = await reader.select().from(c).where(and(eq(c.companyId, companyId), eq(c.id, id), isNull(c.deletedAt)));
    return row ?? null;
  }

  async findMany(companyId: string, ids: string[], reader: Tx | typeof db = db): Promise<TruckingConsignmentRecord[]> {
    if (!ids.length) return [];
    return reader.select().from(c).where(and(eq(c.companyId, companyId), inArray(c.id, ids), isNull(c.deletedAt)));
  }

  /** The consignment of an FTL trip (live trip link). */
  async findByTrip(companyId: string, tripId: string, reader: Tx | typeof db = db): Promise<TruckingConsignmentRecord | null> {
    const [row] = await reader.select().from(c).where(and(eq(c.companyId, companyId), eq(c.tripId, tripId), isNull(c.deletedAt)));
    return row ?? null;
  }

  /** The consignments on these trips. */
  async findByTrips(companyId: string, tripIds: string[]): Promise<TruckingConsignmentRecord[]> {
    if (!tripIds.length) return [];
    return db.select().from(c).where(and(eq(c.companyId, companyId), inArray(c.tripId, tripIds), isNull(c.deletedAt)));
  }

  /** The worklist: by status and / or job, newest pick-up first (at most 1000; count says how many there are). */
  async list(companyId: string, filter: { status?: ConsignmentStatus; shipmentId?: string }): Promise<TruckingConsignmentRecord[]> {
    return db.select().from(c).where(and(...listClauses(companyId, filter))).orderBy(desc(c.pickupDate), desc(c.createdAt)).limit(MAX_LIST);
  }

  /** How many consignments the worklist's status, job and search match. */
  async count(companyId: string, filter: WorklistFilter): Promise<number> {
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(c).where(and(...worklistClauses(companyId, filter)));
    return Number(row?.n ?? 0);
  }

  /**
   * The consignments still in work that the filter matches, every one of them: the tiles, chips and
   * their views are worked out over these (Owl Council 3, T4), never over a capped list. In work is
   * everything not ready to bill and not cancelled - and a billed or cancelled one while the desk
   * still has something to do on it (Test Council S9-05): a notice on it (a credit owed, a credit note
   * to enter, an internal month not priced), an update to the job that failed or waits longer than
   * `unsentMinutes` - a cancelled one's too: "take its costs off the job" that failed was on no Trucking
   * list (Review 4, B minor 7) - or a billed one's open exception. Ready to bill is Trucking's last status, and
   * exactly where those land.
   */
  async inWork(companyId: string, filter: WorklistFilter, unsentMinutes: number): Promise<TruckingConsignmentRecord[]> {
    return this.inWorkQuery(companyId, filter, unsentMinutes);
  }

  /** The query itself: the volume test asks the database how it runs it. */
  inWorkQuery(companyId: string, filter: WorklistFilter, unsentMinutes: number) {
    // Each of the four ways found by an index of its own (the few, never the whole history), then read as one: an OR over
    // them would read every consignment the company ever had (Owl Council 4, step 7; tests/db/volume.db.test.ts).
    const ids = sql`(
      SELECT w.id FROM trucking_consignment w
      WHERE w.company_id = ${companyId} AND w.status NOT IN ('READY_TO_BILL', 'CANCELLED') AND w.deleted_at IS NULL
      UNION SELECT n.id FROM trucking_consignment n
      WHERE n.company_id = ${companyId} AND n.notices <> '[]'::jsonb AND n.deleted_at IS NULL
      UNION SELECT x.consignment_id FROM trucking_outbox x
      WHERE x.company_id = ${companyId} AND x.status IN ('pending', 'failed') AND x.deleted_at IS NULL
        AND (x.status = 'failed' OR x.created_at < now() - make_interval(mins => ${unsentMinutes}))
      UNION SELECT e.consignment_id FROM trucking_exception e
      JOIN trucking_consignment b ON b.id = e.consignment_id AND b.status = 'READY_TO_BILL'
      WHERE e.company_id = ${companyId} AND e.closed_at IS NULL AND e.deleted_at IS NULL
    )`;
    return db
      .select()
      .from(c)
      .where(and(...worklistClauses(companyId, filter), sql`${c.id} IN ${ids}`))
      .orderBy(desc(c.pickupDate), desc(c.createdAt));
  }

  /** The live dangerous-goods consignments not picked up yet, earliest pick-up first (the setup checklist's ADR item). */
  async adrBeforePickup(companyId: string): Promise<{ ref: string; pickupDate: string }[]> {
    return db
      .select({ ref: c.ref, pickupDate: c.pickupDate })
      .from(c)
      .where(and(eq(c.companyId, companyId), isNull(c.deletedAt), isNull(c.cancelledAt), inArray(c.status, [...BEFORE_PICKUP]), sql`${c.load}->>'adr' = 'true'`))
      .orderBy(asc(c.pickupDate), asc(c.ref));
  }

  /** One page of the worklist the filter matches, newest pick-up first (T4: paged, not capped). */
  async page(companyId: string, filter: WorklistFilter, offset: number, limit: number): Promise<TruckingConsignmentRecord[]> {
    return db
      .select()
      .from(c)
      .where(and(...worklistClauses(companyId, filter)))
      .orderBy(desc(c.pickupDate), desc(c.createdAt), desc(c.id))
      .offset(offset)
      .limit(limit);
  }

  /** The live LTL consignments of a job (not cancelled), locked for the caller's transaction, in id order (as forShipmentLocked). */
  async ltlForShipmentLocked(tx: Tx, companyId: string, shipmentId: string): Promise<TruckingConsignmentRecord[]> {
    return tx
      .select()
      .from(c)
      .where(and(eq(c.companyId, companyId), eq(c.shipmentId, shipmentId), eq(c.scope, "LTL"), isNull(c.cancelledAt), isNull(c.deletedAt)))
      .orderBy(c.id)
      .for("update");
  }

  /** Every live consignment of a job (cancelled ones included), read only. */
  async forShipment(companyId: string, shipmentId: string): Promise<TruckingConsignmentRecord[]> {
    return db.select().from(c).where(and(eq(c.companyId, companyId), eq(c.shipmentId, shipmentId), isNull(c.deletedAt))).orderBy(c.createdAt);
  }

  /**
   * Every live consignment of a job (cancelled ones included), locked for the caller's transaction.
   * Locked in id order (the rows are locked as they are sorted), so two transactions locking the
   * same job's consignments take them in the same order and never deadlock.
   */
  async forShipmentLocked(tx: Tx, companyId: string, shipmentId: string): Promise<TruckingConsignmentRecord[]> {
    return tx.select().from(c).where(and(eq(c.companyId, companyId), eq(c.shipmentId, shipmentId), isNull(c.deletedAt))).orderBy(c.id).for("update");
  }

  /**
   * The consignments a transaction is about to work on, locked in ONE statement in id order
   * (Test Council S13-01, S8-13; the lock order is stated in services/lockOrder.ts): every
   * consignment of the job, the consignments named, and those carried by the trips named (an FTL
   * trip's own, an LTL trip's by its legs). A transaction over several jobs - an LTL trip - must take
   * them all here, in one pass: two passes would not be in id order.
   */
  async lockInOrder(tx: Tx, companyId: string, of: { shipmentId?: string | null; consignmentIds?: string[]; tripIds?: string[] }): Promise<TruckingConsignmentRecord[]> {
    const which: SQL[] = [];
    if (of.shipmentId) which.push(eq(c.shipmentId, of.shipmentId));
    if (of.consignmentIds?.length) which.push(inArray(c.id, of.consignmentIds));
    if (of.tripIds?.length) {
      which.push(inArray(c.tripId, of.tripIds));
      which.push(
        inArray(
          c.id,
          tx
            .select({ id: truckingLegTable.consignmentId })
            .from(truckingLegTable)
            .where(and(eq(truckingLegTable.companyId, companyId), inArray(truckingLegTable.tripId, of.tripIds), isNull(truckingLegTable.deletedAt))),
        ),
      );
    }
    if (!which.length) return [];
    return tx.select().from(c).where(and(eq(c.companyId, companyId), isNull(c.deletedAt), or(...which))).orderBy(c.id).for("update");
  }

  /**
   * Writes `values` only when the row still matches the guard (its version, a stamp still empty,
   * …) and is not deleted; bumps the version. Null when nothing matched: someone changed the
   * consignment meanwhile, or the guarded state no longer holds.
   */
  async update(tx: Tx, companyId: string, id: string, values: ConsignmentValues, guard: ConsignmentGuard = {}): Promise<TruckingConsignmentRecord | null> {
    const [row] = await tx
      .update(c)
      .set({ ...values, version: sql`${c.version} + 1`, updatedAt: new Date() })
      .where(and(eq(c.companyId, companyId), eq(c.id, id), isNull(c.deletedAt), ...guardSql(guard)))
      .returning();
    return row ?? null;
  }

  /**
   * Adds a notice unless one with its key is there (so a retried write adds it once); the version
   * is not bumped - a notice is no edit. True when it was added.
   */
  async addNotice(tx: Tx, companyId: string, id: string, notice: ConsignmentNotice): Promise<boolean> {
    const rows = await tx
      .update(c)
      .set({ notices: sql`${c.notices} || ${JSON.stringify([notice])}::jsonb`, updatedAt: new Date() })
      .where(and(eq(c.companyId, companyId), eq(c.id, id), isNull(c.deletedAt), sql`NOT (${c.notices} @> ${JSON.stringify([{ key: notice.key }])}::jsonb)`))
      .returning({ id: c.id });
    return rows.length > 0;
  }

  /** Removes the notices whose key is one of `keys`; answers the notices removed. */
  async removeNotices(tx: Tx, companyId: string, id: string, keys: string[]): Promise<ConsignmentNotice[]> {
    if (!keys.length) return [];
    const [row] = await tx.select({ notices: c.notices }).from(c).where(and(eq(c.companyId, companyId), eq(c.id, id), isNull(c.deletedAt))).for("update");
    const removed = (row?.notices ?? []).filter((n) => keys.includes(n.key));
    if (!removed.length) return [];
    await tx
      .update(c)
      .set({ notices: (row?.notices ?? []).filter((n) => !keys.includes(n.key)), updatedAt: new Date() })
      .where(and(eq(c.companyId, companyId), eq(c.id, id)));
    return removed;
  }

  /**
   * A page of the consignments whose department may need refreshing from Shipments (not
   * cancelled; before the POD, or never given one), by id after `afterId`.
   */
  async forDepartmentRefresh(companyId: string, afterId: string | null, limit: number): Promise<TruckingConsignmentRecord[]> {
    const clauses: SQL[] = [eq(c.companyId, companyId), isNull(c.deletedAt), isNull(c.cancelledAt), sql`(${c.podReceivedAt} IS NULL OR ${c.department} = '')`];
    if (afterId) clauses.push(sql`${c.id} > ${afterId}`);
    return db.select().from(c).where(and(...clauses)).orderBy(c.id).limit(limit);
  }

  /**
   * The live consignment that names a quote (one per quote, however it is priced), when there is
   * one. The reference is compared without the letters of the quote's Freight Mode: a consignment
   * that holds it from before a rename, or as it was typed, still names that quote
   * (lib/salesReference) - as the unique index compares it.
   */
  async liveByQuote(companyId: string, quoteNumber: string, reader: Tx | typeof db = db): Promise<TruckingConsignmentRecord | null> {
    const [row] = await reader
      .select()
      .from(c)
      .where(and(
        eq(c.companyId, companyId),
        sql`${plainSalesReferenceSql(c.quoteNumber)} = ${plainSalesReference(quoteNumber)}`,
        isNull(c.cancelledAt),
        isNull(c.deletedAt),
      ));
    return row ?? null;
  }

  /**
   * The refs of the consignments that name a quote, the oldest first: priced from it or with its
   * number typed, cancelled ones too - each is a record that points at the quote. Compared
   * without the letters of the quote's Freight Mode, as liveByQuote.
   */
  async refsNamingQuote(companyId: string, quoteNumber: string): Promise<string[]> {
    const rows = await db
      .select({ ref: c.ref })
      .from(c)
      .where(and(eq(c.companyId, companyId), isNull(c.deletedAt), sql`${plainSalesReferenceSql(c.quoteNumber)} = ${plainSalesReference(quoteNumber)}`))
      .orderBy(c.createdAt, c.id);
    return rows.map((r) => r.ref);
  }

  /** The leg of an FTL consignment on its trip. */
  async insertLeg(tx: Tx, companyId: string, consignmentId: string, tripId: string): Promise<void> {
    await tx.insert(truckingLegTable).values({ companyId, consignmentId, tripId, seq: 1, kind: "DIRECT", status: "PLANNED" });
  }

  /** Soft-deletes the FTL (DIRECT) legs of a trip. */
  async retireLegs(tx: Tx, companyId: string, tripId: string): Promise<void> {
    const now = new Date();
    await tx
      .update(truckingLegTable)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(truckingLegTable.companyId, companyId), eq(truckingLegTable.tripId, tripId), isNull(truckingLegTable.deletedAt)));
  }

  /** The real costs of these consignments' live legs: those an approved haulier invoice line covers (as the Reports count them). */
  async legRealCosts(companyId: string, consignmentIds: string[]): Promise<LegRealCost[]> {
    if (!consignmentIds.length) return [];
    const ids = sql`SELECT jsonb_array_elements_text(${JSON.stringify(consignmentIds)}::jsonb)::uuid`;
    const { rows } = await db.execute<Record<string, unknown>>(sql`
      SELECT p.leg_id, p.consignment_id, p.trip_id, p.real_czk, p.invoice_number
      FROM (${legCostParts(companyId, ids)}) p WHERE p.real_czk IS NOT NULL`);
    return rows.map((r) => ({
      legId: String(r.leg_id),
      consignmentId: String(r.consignment_id),
      tripId: r.trip_id == null ? null : String(r.trip_id),
      realCzk: Number(r.real_czk),
      invoiceNumber: String(r.invoice_number ?? ""),
    }));
  }
}

export const consignmentRepository = new ConsignmentRepository();
