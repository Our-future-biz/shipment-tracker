import { and, asc, eq, inArray, isNull, sql, type InferSelectModel, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { TenantRepository, type AnyDb } from "../db/repository";

// Claiming and settling the rows of a service's own outbox table (one that spreads outboxColumns).
// The service's repository extends this and adds what is particular to it (writing rows,
// cancelling them, its views of them).

type OutboxTable = PgTable & {
  id: PgColumn;
  createdAt: PgColumn;
  updatedAt: PgColumn;
  deletedAt: PgColumn;
  companyId: PgColumn;
  status: PgColumn;
  attempts: PgColumn;
  nextAttemptAt: PgColumn;
  lockedUntil: PgColumn;
  lastError: PgColumn;
  actingUserId: PgColumn;
  actingRole: PgColumn;
};

/** Who rows written by a user no longer there are sent as when they are sent again. */
export interface ReplaceActors {
  /** Acting user ids that are no live user any more ("" included) */
  gone: string[];
  userId: string;
  role: string;
}

export interface OutboxRepositoryOptions {
  /**
   * Column (SQL name) whose updates must go out in order, one at a time, e.g. "shipment_id" - or columns: one
   * shipment's updates to each target in order ("shipment_id", "target"), a target that cannot be reached
   * holding up only its own.
   */
  orderKey: string | readonly string[];
  /** last_error kept on a row delivered after it was cancelled (the target got it anyway). */
  sentAfterCancelNote: string;
  /**
   * Kinds (the table's `kind` column) whose payload is the whole value of what it sets - a date, a
   * plate: one of them that failed is obsolete once a newer row of the same kind and order key was
   * sent, and "Send again" cancels it instead of sending the older value over the newer one.
   */
  wholeValueKinds?: readonly string[];
  /** The column (SQL name) the kinds are read from: "kind", unless the table names it otherwise ("topic"). */
  kindColumn?: string;
  /**
   * Kinds whose payload is the whole value of one source under the order key - the lines of one
   * consignment or trip in a job's Costs Breakdown (the target replaces them by sourceRef), one
   * trip's announcement to the warehouse (by tripRef). A failed row is obsolete once a newer row of
   * the same group, order key and source (the table's jsonb `payload` at `key`) was sent, and "Send
   * again" cancels it: sent later, an old price would replace the new one (Owl Council 3, T3).
   */
  wholeValueBySource?: readonly { kinds: readonly string[]; key: string }[];
}

/** last_error of a failed row cancelled because a newer value of it went out ("Send again", or supersedeFailedBy). */
export const SUPERSEDED_NOTE = "Not sent again: a later update of the same value was sent since";

// A claimed row is held this long; a delivery that dies leaves it to the next run after that.
const LOCK = sql`interval '2 minutes'`;

/** Rows y and x have the same order key (every column of it). */
const sameOrderKey = (orderKey: string | readonly string[]): SQL =>
  sql.join(
    (typeof orderKey === "string" ? [orderKey] : orderKey).map((column) => sql`y.${sql.identifier(column)} = x.${sql.identifier(column)}`),
    sql` AND `,
  );

export abstract class OutboxRepository<TTable extends OutboxTable> extends TenantRepository<TTable> {
  protected readonly outbox: OutboxRepositoryOptions;

  constructor(db: AnyDb, table: TTable, tableName: string, outbox: OutboxRepositoryOptions) {
    super(db, table, tableName);
    this.outbox = outbox;
  }

  // Takes up to `limit` due rows for delivery and counts the attempt. Safe to run from several
  // places at once (the cron and the local timer, or two app instances): rows are claimed with
  // SKIP LOCKED and held for a while. Updates of one order key go out in the order they were
  // made — a row waits while an older one of the same key is still pending. A row that failed
  // for good does not hold the later ones back (it is shown, warned about and can be sent again).
  // `scope` narrows the rows (it refers to the candidate row as `x`).
  // Each claim adds one to `attempts`, which then serves as the claim's token: only the run
  // holding the latest claim can settle the row (markSent / markRetry / markFailed).
  protected async claimDueRows(limit: number, scope: SQL = sql``) {
    const o = this.table;
    const sameKey = sameOrderKey(this.outbox.orderKey);
    const res = await this.db.execute(sql`
      UPDATE ${o} SET locked_until = now() + ${LOCK}, attempts = attempts + 1, updated_at = now()
      WHERE id IN (
        SELECT x.id FROM ${o} x
        WHERE x.status = 'pending' AND x.deleted_at IS NULL AND x.next_attempt_at <= now()
          AND (x.locked_until IS NULL OR x.locked_until < now())
          ${scope}
          AND NOT EXISTS (
            SELECT 1 FROM ${o} y
            WHERE ${sameKey} AND y.status = 'pending' AND y.deleted_at IS NULL
              AND (y.created_at, y.id) < (x.created_at, x.id))
        ORDER BY x.created_at, x.id
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED)
      RETURNING id`);
    return (res.rows as { id: string }[]).map((r) => r.id);
  }

  // Settles a delivered row. A row cancelled meanwhile is recorded as sent too, since the target
  // did get it. Returns the status the row had ("pending" or "cancelled"), or null when the claim
  // was lost (another run took the row again after the lock ran out and settles it).
  async markSent(id: string, attempts: number): Promise<"pending" | "cancelled" | null> {
    const o = this.table;
    const res = await this.db.execute(sql`
      UPDATE ${o} SET status = 'sent', sent_at = now(), locked_until = NULL, updated_at = now(),
        last_error = CASE WHEN p.was = 'cancelled' THEN ${this.outbox.sentAfterCancelNote} ELSE '' END
      FROM (SELECT id, status AS was FROM ${o} WHERE id = ${id} FOR UPDATE) p
      WHERE ${o}.id = p.id AND ${o}.attempts = ${attempts} AND ${o}.status IN ('pending', 'cancelled')
      RETURNING p.was`);
    const was = (res.rows as { was: string }[])[0]?.was;
    return was === "pending" || was === "cancelled" ? was : null;
  }

  async markRetry(id: string, attempts: number, error: string, nextAttemptAt: Date) {
    const o = this.table;
    await this.db.execute(sql`
      UPDATE ${o} SET next_attempt_at = ${nextAttemptAt.toISOString()}, locked_until = NULL, last_error = ${error}, updated_at = now()
      WHERE id = ${id} AND attempts = ${attempts} AND status = 'pending'`);
  }

  async markFailed(id: string, attempts: number, error: string) {
    const o = this.table;
    await this.db.execute(sql`
      UPDATE ${o} SET status = 'failed', locked_until = NULL, last_error = ${error}, updated_at = now()
      WHERE id = ${id} AND attempts = ${attempts} AND status = 'pending'`);
  }

  /** The company's rows that failed for good, matching `where` (the table's own columns), oldest first. */
  async failedWhere(companyId: string, where?: SQL): Promise<InferSelectModel<TTable>[]> {
    const o = this.table;
    const rows = await this.db
      .select()
      .from(o as PgTable)
      .where(and(eq(o.companyId, companyId), eq(o.status, "failed"), isNull(o.deletedAt), where))
      .orderBy(asc(o.createdAt), asc(o.id));
    return rows as InferSelectModel<TTable>[];
  }

  // "Send again": failed rows go back to pending, due now, with a fresh count of attempts. Rows
  // written by a user who is no longer there are sent as `replace` (the service identity) — they
  // would only fail again. Returns the rows requeued.
  async requeueFailed(companyId: string, ids: string[], replace: ReplaceActors | null) {
    if (!ids.length) return [];
    const o = this.table;
    await this.cancelSuperseded(companyId, sql`x.id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`);
    const gone = replace?.gone.length ? replace.gone : null;
    const actor = (col: string, value: string) =>
      gone ? sql`CASE WHEN acting_user_id IN (${sql.join(gone.map((g) => sql`${g}`), sql`, `)}) THEN ${value} ELSE ${sql.identifier(col)} END` : sql.identifier(col);
    const res = await this.db.execute(sql`
      UPDATE ${o} SET status = 'pending', attempts = 0, next_attempt_at = now(), locked_until = NULL, last_error = '', updated_at = now(),
        acting_role = ${actor("acting_role", replace?.role ?? "")}, acting_user_id = ${actor("acting_user_id", replace?.userId ?? "")}
      WHERE company_id = ${companyId} AND id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)}) AND status = 'failed' AND deleted_at IS NULL
      RETURNING id`);
    const requeued = (res.rows as { id: string }[]).map((r) => r.id);
    if (!requeued.length) return [];
    const rows = await this.db
      .select()
      .from(o as PgTable)
      .where(inArray(o.id, requeued))
      .orderBy(asc(o.createdAt), asc(o.id));
    return rows as InferSelectModel<TTable>[];
  }

  /**
   * After the row `sentId` was sent: the company's failed rows of its order key that it makes obsolete
   * (cancelSuperseded) are cancelled at once, so they are no longer shown, warned about or sent again.
   * For an outbox whose rows are read as whole values; returns how many were cancelled.
   */
  async supersedeFailedBy(companyId: string, sentId: string): Promise<number> {
    const sameKey = sameOrderKey(this.outbox.orderKey);
    return this.cancelSuperseded(companyId, sql`EXISTS (SELECT 1 FROM ${this.table} y WHERE y.id = ${sentId} AND y.company_id = x.company_id AND ${sameKey})`);
  }

  // A failed row of a whole-value kind with a newer row of the same kind and order key already sent:
  // what it would set is out of date, so it is cancelled rather than sent over the newer value. The
  // same for a whole value of one source: a newer row of its group with the same source. `scope`
  // narrows the failed rows (it refers to them as `x`). Returns how many were cancelled.
  private async cancelSuperseded(companyId: string, scope: SQL): Promise<number> {
    const o = this.table;
    const sameKey = sameOrderKey(this.outbox.orderKey);
    const kind = sql.identifier(this.outbox.kindColumn ?? "kind");
    let cancelled = 0;
    const kinds = this.outbox.wholeValueKinds;
    if (kinds?.length) {
      const res = await this.db.execute(sql`
        UPDATE ${o} x SET status = 'cancelled', locked_until = NULL, last_error = ${SUPERSEDED_NOTE}, updated_at = now()
        WHERE x.company_id = ${companyId} AND ${scope}
          AND x.status = 'failed' AND x.deleted_at IS NULL
          AND x.${kind} IN (${sql.join(kinds.map((k) => sql`${k}`), sql`, `)})
          AND EXISTS (
            SELECT 1 FROM ${o} y
            WHERE y.company_id = x.company_id AND ${sameKey} AND y.${kind} = x.${kind} AND y.status = 'sent' AND y.deleted_at IS NULL
              AND (y.created_at, y.id) > (x.created_at, x.id))`);
      cancelled += res.rowCount ?? 0;
    }
    for (const group of this.outbox.wholeValueBySource ?? []) {
      if (!group.kinds.length) continue;
      const groupKinds = sql.join(group.kinds.map((k) => sql`${k}`), sql`, `);
      const res = await this.db.execute(sql`
        UPDATE ${o} x SET status = 'cancelled', locked_until = NULL, last_error = ${SUPERSEDED_NOTE}, updated_at = now()
        WHERE x.company_id = ${companyId} AND ${scope}
          AND x.status = 'failed' AND x.deleted_at IS NULL
          AND x.${kind} IN (${groupKinds})
          AND EXISTS (
            SELECT 1 FROM ${o} y
            WHERE y.company_id = x.company_id AND ${sameKey} AND y.${kind} IN (${groupKinds})
              AND y.payload ->> ${group.key}::text = x.payload ->> ${group.key}::text
              AND y.status = 'sent' AND y.deleted_at IS NULL
              AND (y.created_at, y.id) > (x.created_at, x.id))`);
      cancelled += res.rowCount ?? 0;
    }
    return cancelled;
  }

  // Rows not delivered in time: failed for good, or still pending after `minutes`. Counts and the
  // oldest pending one — of all companies for the warning log, of one with `companyId` (the
  // warehouse managers' cockpit).
  async unsentHealth(minutes: number, companyId?: string) {
    const o = this.table;
    const [row] = await this.db
      .select({
        failed: sql<number>`count(*) FILTER (WHERE ${o.status} = 'failed')`,
        stale: sql<number>`count(*) FILTER (WHERE ${o.status} = 'pending' AND ${o.createdAt} < now() - make_interval(mins => ${minutes}))`,
        oldest: sql<Date | string | null>`min(${o.createdAt}) FILTER (WHERE ${o.status} = 'pending' AND ${o.createdAt} < now() - make_interval(mins => ${minutes}))`,
      })
      .from(o as PgTable)
      .where(and(inArray(o.status, ["pending", "failed"]), isNull(o.deletedAt), companyId ? eq(o.companyId, companyId) : undefined));
    return {
      failed: Number(row?.failed ?? 0),
      stalePending: Number(row?.stale ?? 0),
      oldestPending: row?.oldest ? new Date(row.oldest).toISOString() : null,
    };
  }

  // Pending rows (all companies) older than `minutes`: count and the oldest, for the warning log.
  async stalePending(minutes: number) {
    const o = this.table;
    const [row] = await this.db
      .select({ n: sql<number>`count(*)`, oldest: sql<Date | string | null>`min(${o.createdAt})` })
      .from(o as PgTable)
      .where(and(eq(o.status, "pending"), isNull(o.deletedAt), sql`${o.createdAt} < now() - make_interval(mins => ${minutes})`));
    return { count: Number(row?.n ?? 0), oldest: row?.oldest ? new Date(row.oldest).toISOString() : null };
  }
}
