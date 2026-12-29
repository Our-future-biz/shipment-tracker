import { and, desc, eq, gte, inArray, like, not, notExists, notInArray, or, sql, type Column } from "drizzle-orm";
import { alias, unionAll } from "drizzle-orm/pg-core";
import { db, type Tx } from "../db/db";
import { shipmentTable } from "../schemas/shipment.schema";
import { shipmentAuditTable, type NewShipmentAuditRecord, type ShipmentAuditRecord } from "../schemas/shipmentAudit.schema";
import { shipmentCommentTable } from "../schemas/shipmentComment.schema";
import { shipmentNoteTable } from "../schemas/shipmentNote.schema";
import { shipmentTaskTable } from "../schemas/shipmentTask.schema";
import { shipmentTrackingEventTable } from "../schemas/shipmentTrackingEvent.schema";

/**
 * The lines lastTouchedSince leaves out: what somebody did to a job that is no touch of it (the
 * caller's rule, services/managersCockpitTeam.service NOT_A_TOUCH).
 */
export interface NotATouch {
  /** History fields whose lines never count. */
  fields: readonly string[];
  /** A field whose lines do not count when their text starts with one of `startsWith`. */
  lines: { field: string; startsWith: readonly string[] };
  /**
   * A history field whose line comes with a to-do and a chat line written in the same write turn -
   * so at the very same moment, the turn's own time - which do not count either.
   */
  writtenWith: string;
  /**
   * History fields whose line marks the whole save it is written in as no touch: the job's other
   * history lines of the same write turn - the same job at the very same moment - do not count
   * either (the Holiday Cover the absence-cover job sets or clears, beside its own line).
   */
  savedWith: readonly string[];
}

// The audit log is append-only and has no created/updated/deleted columns, so it does not use
// the tenant base repository; every entry is written with the shipment's company.
class ShipmentAuditRepository {
  async create(data: NewShipmentAuditRecord, tx: Tx | typeof db = db): Promise<void> {
    await tx.insert(shipmentAuditTable).values(data);
  }

  /**
   * Lines another service tells at least once, each under an id of its own: one written already is left. Nothing is
   * written on a shipment the company does not have.
   */
  async createWithIds(companyId: string, shipmentId: string, lines: readonly (Omit<NewShipmentAuditRecord, "id" | "companyId" | "shipmentId"> & { id: string })[]): Promise<void> {
    if (lines.length === 0) return;
    const [shipment] = await db
      .select({ id: shipmentTable.id })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.id, shipmentId), eq(shipmentTable.companyId, companyId)))
      .limit(1);
    if (!shipment) return;
    await db
      .insert(shipmentAuditTable)
      .values(lines.map((line) => ({ ...line, companyId, shipmentId })))
      .onConflictDoNothing({ target: shipmentAuditTable.id });
  }

  /** A shipment's changes of the given fields, newest first. */
  async listByShipmentId(shipmentId: string, companyId: string, fields: readonly string[], limit: number, tx: Tx | typeof db = db): Promise<ShipmentAuditRecord[]> {
    return tx
      .select()
      .from(shipmentAuditTable)
      .where(and(
        eq(shipmentAuditTable.companyId, companyId),
        eq(shipmentAuditTable.shipmentId, shipmentId),
        inArray(shipmentAuditTable.field, [...fields]),
      ))
      .orderBy(desc(shipmentAuditTable.changedAt), desc(shipmentAuditTable.id))
      .limit(limit);
  }

  /** Whether the shipment's history has a line of `field` whose old value is `oldValue` (a key another service wrote it with). */
  async hasValue(companyId: string, shipmentId: string, field: string, oldValue: string, tx: Tx | typeof db = db): Promise<boolean> {
    const [row] = await tx
      .select({ id: shipmentAuditTable.id })
      .from(shipmentAuditTable)
      .where(and(eq(shipmentAuditTable.companyId, companyId), eq(shipmentAuditTable.shipmentId, shipmentId), eq(shipmentAuditTable.field, field), eq(shipmentAuditTable.oldValue, oldValue)))
      .limit(1);
    return !!row;
  }

  /**
   * Lines of one field another service tells at least once, each kept once by its old value (the quote lines
   * Trucking's own lines replaced). The look for each and its write happen in one transaction under a lock of the
   * shipment's field: two deliveries at the same moment would else both find nothing and both write (as
   * shipmentComment.repository createWithHistoryOnce). How many were written.
   */
  async createEachOnce(companyId: string, shipmentId: string, field: string, lines: readonly { userId: string; oldValue: string; newValue: string | null }[]): Promise<number> {
    if (lines.length === 0) return 0;
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`shipments-history-once:${companyId}:${shipmentId}:${field}`}))`);
      let written = 0;
      for (const line of lines) {
        if (await this.hasValue(companyId, shipmentId, field, line.oldValue, tx)) continue;
        await this.create({ companyId, shipmentId, field, ...line }, tx);
        written++;
      }
      return written;
    });
  }

  /**
   * The newest change of a field on a shipment, for each ask: one row per shipment and field, all
   * asks in one query. An ask names the fields and the shipments it wants them for, so a field
   * that matters on a few shipments only (how long a waiting status has stood) is not read for
   * all of them. For Shipments → Managers' cards.
   */
  async latestByShipmentIds(companyId: string, asks: readonly { fields: readonly string[]; shipmentIds: readonly string[] }[]): Promise<ShipmentAuditRecord[]> {
    const wanted = asks.filter((a) => a.fields.length > 0 && a.shipmentIds.length > 0);
    if (wanted.length === 0) return [];
    return db
      .selectDistinctOn([shipmentAuditTable.shipmentId, shipmentAuditTable.field])
      .from(shipmentAuditTable)
      .where(and(
        eq(shipmentAuditTable.companyId, companyId),
        or(...wanted.map((a) => and(inArray(shipmentAuditTable.field, [...a.fields]), inArray(shipmentAuditTable.shipmentId, [...a.shipmentIds])))),
      ))
      .orderBy(shipmentAuditTable.shipmentId, shipmentAuditTable.field, desc(shipmentAuditTable.changedAt), desc(shipmentAuditTable.id));
  }

  /**
   * When each job was last touched, as far as that was at or after `since`: the newest of a change
   * in its history, a chat line, a to-do written or ticked off, a task ticked and a tracking event
   * recorded - but none of what `notATouch` names. A job with none of them since then has no
   * entry. For Shipments → Managers' "Not touched" (lib/managersCockpitTeam), which asks only
   * whether ANY touch is recent.
   *
   * One statement for the five tables - the page asks every minute, and five would take five of
   * the pool's ten connections. Bounded by `since` everywhere, never a job's whole history:
   *   history, chat, to-dos written, tracking events   the company's rows since then, by each
   *       table's index on company and time (company_id + created_at; the history's company_id +
   *       changed_at, migration 0087) - a week or so of one company, whatever job they are on:
   *       the caller keeps its own. Narrowing these to the jobs would hand the statement every
   *       job id four times more and read each job's rows by shipment_id, older ones included;
   *   to-dos ticked off, tasks ticked   no index knows done_at or completed_at, so these two are
   *       asked only of `shipmentIds` (the jobs old enough to be untouched), by shipment_id.
   * A chat line or a to-do written with a `notATouch.writtenWith` line is found by that line: the
   * same job at the same moment, by the history's index on company and time too - and so is a
   * history line of a save a `notATouch.savedWith` line marks.
   */
  async lastTouchedSince(companyId: string, shipmentIds: readonly string[], since: Date, notATouch: NotATouch): Promise<Map<string, Date>> {
    if (shipmentIds.length === 0) return new Map();
    const ids = [...shipmentIds];
    const [history, chat, notes, tasks, events] = [shipmentAuditTable, shipmentCommentTable, shipmentNoteTable, shipmentTaskTable, shipmentTrackingEventTable];
    const { fields, lines, writtenWith, savedWith } = notATouch;
    // The history read again under its own name, for the line that marks a save (savedWith).
    const marker = alias(shipmentAuditTable, "saved_with");
    const countedLine = and(
      ...(fields.length ? [notInArray(history.field, [...fields])] : []),
      ...(lines.startsWith.length ? [not(and(eq(history.field, lines.field), or(...lines.startsWith.map((start) => like(history.newValue, `${start}%`))))!)] : []),
      // A line of a save another line marks as no touch: found by that line, as a chat line written with a
      // nudge is - the same job at the same moment, by the history's index on company and time.
      ...(savedWith.length
        ? [
            notExists(
              db
                .select({ one: sql`1` })
                .from(marker)
                .where(and(eq(marker.companyId, companyId), eq(marker.changedAt, history.changedAt), eq(marker.shipmentId, history.shipmentId), inArray(marker.field, [...savedWith]))),
            ),
          ]
        : []),
    );
    const notWrittenWith = (shipmentId: Column, at: Column) =>
      notExists(
        db
          .select({ one: sql`1` })
          .from(history)
          .where(and(eq(history.companyId, companyId), eq(history.changedAt, at), eq(history.shipmentId, shipmentId), eq(history.field, writtenWith))),
      );
    const touches = unionAll(
      db.select({ shipmentId: history.shipmentId, at: sql<Date>`${history.changedAt}`.as("at") }).from(history).where(and(eq(history.companyId, companyId), gte(history.changedAt, since), countedLine)),
      db
        .select({ shipmentId: chat.shipmentId, at: sql<Date>`${chat.createdAt}`.as("at") })
        .from(chat)
        .where(and(eq(chat.companyId, companyId), gte(chat.createdAt, since), notWrittenWith(chat.shipmentId, chat.createdAt))),
      db
        .select({ shipmentId: notes.shipmentId, at: sql<Date>`${notes.createdAt}`.as("at") })
        .from(notes)
        .where(and(eq(notes.companyId, companyId), gte(notes.createdAt, since), notWrittenWith(notes.shipmentId, notes.createdAt))),
      db.select({ shipmentId: notes.shipmentId, at: sql<Date>`${notes.doneAt}`.as("at") }).from(notes).where(and(eq(notes.companyId, companyId), inArray(notes.shipmentId, ids), gte(notes.doneAt, since))),
      db.select({ shipmentId: tasks.shipmentId, at: sql<Date>`${tasks.completedAt}`.as("at") }).from(tasks).where(and(eq(tasks.companyId, companyId), inArray(tasks.shipmentId, ids), gte(tasks.completedAt, since))),
      db.select({ shipmentId: events.shipmentId, at: sql<Date>`${events.createdAt}`.as("at") }).from(events).where(and(eq(events.companyId, companyId), gte(events.createdAt, since))),
    ).as("touches");
    const rows = await db
      .select({ shipmentId: touches.shipmentId, at: sql<Date>`max(${touches.at})`.mapWith(history.changedAt) })
      .from(touches)
      .groupBy(touches.shipmentId);
    return new Map(rows.map((r) => [r.shipmentId, r.at]));
  }

  /**
   * The company's changes since `since` that the audit line of Shipments → Managers asks about
   * (lib/managersCockpitAudit historyAsk), the newest first, each with its job's number and
   * Handled By as they are now. A deleted job's changes are among them: its deletion is one.
   *
   * Read by the index on (company_id, changed_at) (migration 0087) - a week of the company's
   * history - and narrowed to the few fields asked for; the job is joined by its key only for the
   * rows that are left.
   */
  async changesSince(
    companyId: string,
    since: Date,
    ask: { fields: readonly string[]; fieldPrefixes: readonly string[]; turnedInto: readonly { field: string; value: string }[] },
    limit: number,
  ) {
    const audit = shipmentAuditTable;
    const wanted = [
      ...(ask.fields.length ? [inArray(audit.field, [...ask.fields])] : []),
      ...ask.fieldPrefixes.map((prefix) => like(audit.field, `${prefix}%`)),
      ...ask.turnedInto.map((t) => and(eq(audit.field, t.field), eq(audit.newValue, t.value))),
    ];
    if (wanted.length === 0) return [];
    return db
      .select({
        shipmentId: audit.shipmentId,
        jobNumber: shipmentTable.jobNumber,
        personInCharge: shipmentTable.personInCharge,
        userId: audit.userId,
        field: audit.field,
        oldValue: audit.oldValue,
        newValue: audit.newValue,
        changedAt: audit.changedAt,
      })
      .from(audit)
      .innerJoin(shipmentTable, and(eq(shipmentTable.id, audit.shipmentId), eq(shipmentTable.companyId, audit.companyId)))
      .where(and(eq(audit.companyId, companyId), gte(audit.changedAt, since), or(...wanted)))
      .orderBy(desc(audit.changedAt), desc(audit.id))
      .limit(limit);
  }
}

export const shipmentAuditRepository = new ShipmentAuditRepository();
