import { and, desc, eq, gte, inArray, isNotNull, lt, max, or, sql, type SQL } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import type { TruckingAuditKey } from "../interfaces/managers.interfaces";
import { truckingConsignmentTable, truckingLegTable, truckingTripTable } from "../schemas/truckingConsignment.schema";
import { truckingEventTable, type NewTruckingEventRecord, type TruckingEventKind, type TruckingEventPayload } from "../schemas/truckingEvent.schema";

/** An event to append, without the company (the repository that writes it adds it). */
export type TruckingEventInput = Omit<NewTruckingEventRecord, "companyId" | "id" | "at">;

const e = truckingEventTable;
const MAX_EVENTS = 200;

// trucking_event is append-only (a trigger refuses UPDATE and DELETE). Events are written in the
// same transaction as the change they describe, so there is never a change without its event.
export async function appendEvent(tx: Tx | typeof db, companyId: string, event: TruckingEventInput): Promise<void> {
  await tx.insert(truckingEventTable).values({ ...event, companyId });
}

/**
 * The company's last event, as a mark of whether anything changed: every change of Trucking's writes one with it (above).
 * "" when nothing has happened yet.
 */
export async function lastEventId(companyId: string): Promise<string> {
  const [row] = await db.select({ id: e.id }).from(e).where(eq(e.companyId, companyId)).orderBy(sql`${e.at} DESC NULLS LAST`).limit(1);
  return row?.id ?? "";
}

/** Whether the consignment already has an event of this kind (a redelivered message notes it once). */
export async function hasEvent(reader: Tx | typeof db, companyId: string, consignmentId: string, kind: NewTruckingEventRecord["kind"]): Promise<boolean> {
  const [row] = await reader
    .select({ id: e.id })
    .from(e)
    .where(and(eq(e.companyId, companyId), eq(e.consignmentId, consignmentId), eq(e.kind, kind)))
    .limit(1);
  return !!row;
}

/**
 * The notice keys the consignment's events of this kind recorded (payload.facts.noticeKey): what was
 * noticed once stays known after a manager clears the notice, so it is never noticed again.
 */
export async function recordedNoticeKeys(reader: Tx | typeof db, companyId: string, consignmentId: string, kind: NewTruckingEventRecord["kind"]): Promise<Set<string>> {
  const rows = await reader
    .select({ key: sql<string | null>`${e.payload}->'facts'->>'noticeKey'` })
    .from(e)
    .where(and(eq(e.companyId, companyId), eq(e.consignmentId, consignmentId), eq(e.kind, kind)));
  return new Set(rows.map((r) => r.key).filter((k): k is string => !!k));
}

/** The events of a consignment and / or a trip, newest first (at most 200). */
export async function listEvents(companyId: string, about: { consignmentId?: string | null; tripId?: string | null }) {
  const which: SQL[] = [];
  if (about.consignmentId) which.push(eq(e.consignmentId, about.consignmentId));
  if (about.tripId) which.push(eq(e.tripId, about.tripId));
  if (!which.length) return [];
  return db
    .select()
    .from(e)
    .where(and(eq(e.companyId, companyId), or(...which)))
    .orderBy(desc(e.at), desc(e.id))
    .limit(MAX_EVENTS);
}

/** The last payment noted on a haulier invoice (or settlement of a credit note): its event carries the manager's reason when something was against it. */
export async function lastInvoicePaidEvent(companyId: string, haulierCustomerId: string, invoiceId: string) {
  const [row] = await db
    .select({ payload: e.payload })
    .from(e)
    .where(and(eq(e.companyId, companyId), eq(e.customerId, haulierCustomerId), eq(e.kind, "haulier_invoice_paid"), sql`${e.payload} -> 'facts' ->> 'invoiceId' = ${invoiceId}`))
    .orderBy(desc(e.at), desc(e.id))
    .limit(1);
  return row ?? null;
}

/** The changes of the consignments' prices, newest first: whose margin it is (lib/consignmentRules lastPricedBy). */
export async function priceEvents(companyId: string, consignmentIds: string[]) {
  if (!consignmentIds.length) return [];
  return db
    .select()
    .from(e)
    .where(and(eq(e.companyId, companyId), inArray(e.consignmentId, consignmentIds), inArray(e.kind, ["consignment_updated", "trip_repriced"])))
    .orderBy(desc(e.at), desc(e.id));
}

/**
 * A buy price changed after the order went out: a trip's, or a partner delivery's. The same price again (another depot or
 * partner at it) is no change.
 */
const priceChanged = and(
  inArray(e.kind, ["trip_repriced", "partner_delivery_set"]),
  sql`${e.payload} -> 'facts' ->> 'afterOrder' = 'true'`,
  sql`(${e.payload} -> 'facts' -> 'priceBefore' = ${e.payload} -> 'facts' -> 'priceAfter') IS NOT TRUE`,
)!;

/** The buy prices a manager changed since `since` after the order went out (a trip's, or a partner delivery's), newest first. */
export async function priceChangesAfterOrder(companyId: string, since: Date) {
  return db
    .select()
    .from(e)
    .where(and(eq(e.companyId, companyId), gte(e.at, since), priceChanged))
    .orderBy(desc(e.at), desc(e.id));
}

/**
 * When one of the company's users last changed each consignment, or a trip it is or was on (Trucking → Managers, "Not
 * touched"). What a haulier or the app did by itself names no user and is no touch. One nobody changed is left out.
 */
export async function lastTouched(companyId: string, consignmentIds: readonly string[]): Promise<Map<string, Date>> {
  if (!consignmentIds.length) return new Map();
  const ids = [...consignmentIds];
  const l = truckingLegTable;
  const at = max(e.at);
  const [own, onTrip] = await Promise.all([
    db
      .select({ id: e.consignmentId, at })
      .from(e)
      .where(and(eq(e.companyId, companyId), inArray(e.consignmentId, ids), isNotNull(e.byUserId)))
      .groupBy(e.consignmentId),
    // Every truck has a leg, an FTL's too; one taken off a trip keeps its deleted leg.
    db
      .select({ id: l.consignmentId, at })
      .from(l)
      .innerJoin(e, and(eq(e.companyId, l.companyId), eq(e.tripId, l.tripId)))
      .where(and(eq(l.companyId, companyId), inArray(l.consignmentId, ids), isNotNull(e.byUserId)))
      .groupBy(l.consignmentId),
  ]);
  const last = new Map<string, Date>();
  for (const r of [...own, ...onTrip]) {
    if (r.id && r.at && r.at > (last.get(r.id) ?? new Date(0))) last.set(r.id, r.at);
  }
  return last;
}

/** The managers' answers since `since`, newest first (at most 200); with `userId`, those this user is told of. */
export async function answerEvents(companyId: string, since: Date, userId?: string) {
  return db
    .select()
    .from(e)
    .where(
      and(
        eq(e.companyId, companyId),
        gte(e.at, since),
        // As the partial index trucking_event_answer_idx says it.
        sql`payload -> 'answer' IS NOT NULL`,
        userId ? sql`${e.payload} -> 'answer' -> 'to' @> ${JSON.stringify([userId])}::jsonb` : undefined,
      ),
    )
    .orderBy(desc(e.at), desc(e.id))
    .limit(MAX_EVENTS);
}

const fact = (name: string) => sql`${e.payload} -> 'facts' ->> ${sql.raw(`'${name}'`)} = 'true'`;
/** A manager's own answer (managersApprovals): of the trip's changes only a release above the cover is one. */
const answered = sql`${e.payload} -> 'answer' IS NOT NULL`;
const kinds = (...of: TruckingEventKind[]) => inArray(e.kind, of);

/** The figures of the audit line that count Trucking's own events; a cleared sanctions match is the Customer Database's. */
export type TruckingEventAuditKey = Exclude<TruckingAuditKey, "sanctions_cleared">;

/** The time a stamp says, of the events that set one. */
const stampedAt = sql`(CASE ${e.kind}
  WHEN 'stamp_set' THEN ${e.payload} -> 'changes' -> (${e.payload} -> 'facts' ->> 'kind') ->> 'after'
  WHEN 'trip_stamp_set' THEN coalesce(${e.payload} -> 'changes' -> 'departed' ->> 'after', ${e.payload} -> 'changes' -> 'arrived' ->> 'after')
END)::timestamptz`;
const pragueDay = (at: SQL) => sql`(${at} AT TIME ZONE 'Europe/Prague')::date`;

/**
 * Which events each figure of the audit line counts (Council Outlay 16, D34 (a)): one rule for the count and for the
 * list behind it. Most are a manager's alone; a POD is checked by anyone. What the app did by itself (an exact invoice approved, a Billing stamp that fell with a POD) has no
 * user, or no reason or answer of a manager, and is not counted.
 */
const AUDIT: Record<TruckingEventAuditKey, SQL> = {
  margin_approved: kinds("margin_approved"),
  margin_refused: kinds("margin_refused"),
  cover_released: and(kinds("trip_updated"), answered)!,
  price_after_order: priceChanged,
  sanctions_override: and(kinds("consignment_updated"), sql`${e.payload} -> 'facts' -> 'screeningOverride' IS NOT NULL`)!,
  // Picked up of an FTL order or of an LTL pick-up run's goods, or Departed of an LTL run, that the blocked haulier had not confirmed.
  blocked_override: and(kinds("consignment_updated", "trip_stamp_set"), fact("blockedOverride"))!,
  // Confirmed, loaded or departed although the haulier's insurance or licence ended or it is an unreliable VAT payer (Owl Council 4, F5).
  papers_override: and(kinds("transport_order_confirmed", "consignment_updated", "trip_stamp_set"), sql`${e.payload} -> 'facts' -> 'papersOverride' IS NOT NULL`)!,
  // Anyone may take back the haulier's confirmation; the other stamps are a manager's to void (voidNeedsManager).
  stamp_voided: and(kinds("stamp_voided"), sql`${e.payload} -> 'facts' ->> 'kind' <> 'confirmed'`)!,
  // Given the time of an earlier day than the one it was entered on: it can move a deadline (Owl Council 4, m8). A pick-up run's
  // arrival is one stamp: the pick-ups it writes for each of its consignments (facts.byRun) are not counted besides it.
  stamp_backdated: sql`${pragueDay(stampedAt)} < ${pragueDay(sql`${e.at}`)} AND ${e.payload} -> 'facts' -> 'byRun' IS NULL`,
  pod_without_file: and(kinds("stamp_set"), fact("withoutFile"))!,
  pod_over_remarks: and(kinds("pod_checked"), fact("overRemarks"))!,
  pod_replaced: and(kinds("document_replaced"), sql`${e.payload} -> 'facts' -> 'replacedDocumentId' IS NOT NULL`)!,
  return_undone: and(kinds("consignment_returned"), fact("undone"))!,
  notice_cleared: kinds("notice_cleared"),
  // What a cancelled trip or a return costs and is charged, also when nothing is.
  charges_set: kinds("trip_charges_set"),
  // Ours to bear: an exception with an amount, or what an invoice was above the expected cost.
  cost_absorbed: or(
    and(kinds("exception_decided"), sql`${e.payload} -> 'facts' ->> 'decision' = 'ABSORB' AND (${e.payload} -> 'facts' ->> 'amount')::numeric > 0`),
    and(kinds("haulier_invoice_approved"), sql`${e.payload} -> 'facts' ->> 'differenceAction' = 'ABSORB'`),
  )!,
  haulier_extra: and(kinds("exception_decided"), sql`${e.payload} -> 'facts' -> 'haulierExtra' IS NOT NULL`)!,
  invoice_approved: and(kinds("haulier_invoice_approved"), answered)!,
  // The app's own approvals (Owl Council 4, K22): the same event with no manager's answer.
  invoice_auto_approved: and(kinds("haulier_invoice_approved"), sql`${e.payload} -> 'answer' IS NULL`)!,
  invoice_rejected: kinds("haulier_invoice_rejected"),
  paid_although: and(kinds("haulier_invoice_paid"), sql`${e.payload} ->> 'reason' <> ''`)!,
  payment_taken_back: kinds("haulier_invoice_unpaid"),
  pohoda_by_hand: and(kinds("haulier_invoice_updated"), sql`${e.payload} -> 'facts' -> 'pohodaByHand' IS NOT NULL`)!,
  month_closed: kinds("internal_month_closed", "accrual_month_closed"),
  internal_reversed: kinds("internal_reversed"),
  haulier_approved: kinds("haulier_approved"),
  haulier_blocked: kinds("haulier_blocked"),
  haulier_unblocked: kinds("haulier_unblocked"),
  // Known only from the second one on: the first profile brings the accounts with it.
  bank_account_changed: and(kinds("profile_updated"), sql`${e.payload} -> 'changes' -> 'bankAccounts' IS NOT NULL`)!,
  // A DISCOUNT tariff has no versions: its discount is its price.
  tariff_activated: or(kinds("tariff_version_activated"), and(kinds("tariff_updated"), sql`${e.payload} -> 'changes' -> 'discountPercent' IS NOT NULL`))!,
  tariff_discarded: kinds("tariff_version_discarded"),
  settings_changed: kinds("settings_updated", "fuel_index_set"),
};
/** From `from` until before `to`. */
export interface AuditPeriod {
  from: Date;
  to: Date;
}
const audited = (companyId: string, { from, to }: AuditPeriod) => and(eq(e.companyId, companyId), gte(e.at, from), lt(e.at, to), isNotNull(e.byUserId));
const RULES = Object.entries(AUDIT) as [TruckingEventAuditKey, SQL][];

/** How often each thing the audit line counts happened in the period. */
export async function auditCounts(companyId: string, period: AuditPeriod): Promise<Record<TruckingEventAuditKey, number>> {
  const counted = Object.fromEntries(RULES.map(([key, rule]) => [key, sql<number>`(count(*) FILTER (WHERE ${rule}))::int`])) as Record<TruckingEventAuditKey, SQL<number>>;
  const [row] = await db.select(counted).from(e).where(audited(companyId, period));
  return row!;
}

/** The consignments whose margin a manager approved below the floor in the period, each at its last approval. */
export async function marginsApproved(companyId: string, period: AuditPeriod): Promise<{ consignments: number; marginCzk: number }> {
  const last = db
    .selectDistinctOn([e.consignmentId], { marginCzk: sql<number>`(${e.payload} -> 'facts' ->> 'marginCzk')::numeric`.as("margin_czk") })
    .from(e)
    .where(and(audited(companyId, period), AUDIT.margin_approved))
    .orderBy(e.consignmentId, desc(e.at))
    .as("last");
  const [row] = await db.select({ consignments: sql<number>`count(*)::int`, marginCzk: sql<number>`coalesce(sum(${last.marginCzk}), 0)::float8` }).from(last);
  return row!;
}

export interface AuditEvent {
  id: string;
  kind: TruckingEventKind;
  customerId: string | null;
  consignmentId: string | null;
  consignmentRef: string | null;
  tripId: string | null;
  tripRef: string | null;
  byName: string;
  at: Date;
  payload: TruckingEventPayload;
  /** The figures that count it */
  keys: TruckingEventAuditKey[];
}

const countedBy = sql<TruckingEventAuditKey[]>`array_remove(ARRAY[${sql.join(
  RULES.map(([key, rule]) => sql`CASE WHEN ${rule} THEN ${sql.raw(`'${key}'`)} END`),
  sql`, `,
)}]::text[], NULL)`;

/** The events behind one figure, or behind all of them (null), newest first. */
export async function auditEvents(companyId: string, key: TruckingEventAuditKey | null, period: AuditPeriod, limit: number): Promise<AuditEvent[]> {
  const c = truckingConsignmentTable;
  const t = truckingTripTable;
  return db
    .select({ id: e.id, kind: e.kind, customerId: e.customerId, consignmentId: e.consignmentId, consignmentRef: c.ref, tripId: e.tripId, tripRef: t.ref, byName: e.byName, at: e.at, payload: e.payload, keys: countedBy })
    .from(e)
    .leftJoin(c, and(eq(c.id, e.consignmentId), eq(c.companyId, e.companyId)))
    .leftJoin(t, and(eq(t.id, e.tripId), eq(t.companyId, e.companyId)))
    .where(and(audited(companyId, period), key ? AUDIT[key] : or(...RULES.map(([, rule]) => rule))))
    .orderBy(desc(e.at), desc(e.id))
    .limit(limit);
}
