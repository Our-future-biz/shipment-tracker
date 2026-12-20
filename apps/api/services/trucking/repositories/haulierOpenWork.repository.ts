import { and, asc, count, eq, gte, inArray, isNotNull, isNull, ne, notExists, notInArray, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { db } from "../db/db";
import { truckingConsignmentTable, truckingLegTable, truckingTripTable } from "../schemas/truckingConsignment.schema";
import { truckingHaulierInvoiceLineTable, truckingHaulierInvoiceTable } from "../schemas/haulierInvoice.schema";
import type { TripStatus } from "../interfaces/interfaces";
import { countsAsUnpaid } from "../lib/haulierOpenWork";
import { haulierInvoiceRepository } from "./haulierInvoice.repository";

/** What a haulier still has open in the company's Trucking: the Customer Database does not delete it meanwhile. */
export interface HaulierOpenWorkCounts {
  /** Its trips not done and not cancelled */
  openTrips: number;
  /** Its partner deliveries (legs given to it with no trip) not done, of a booking not cancelled */
  openLegs: number;
  /** Its invoices and credit notes not rejected and not paid or settled (lib/haulierOpenWork countsAsUnpaid) */
  unpaidInvoices: number;
  /**
   * Its work done and owed but on no invoice yet: trips done, full trucks cancelled with a haulier cancellation
   * charge, and partner deliveries delivered, made since payments are noted here (paymentTrackingSince)
   */
  notInvoiced: number;
}

/** A trip or a partner delivery a haulier has not finished. */
export interface OpenWorkItem {
  kind: "TRIP" | "DELIVERY";
  /** The trip's id; a partner delivery's consignment */
  id: string;
  haulierId: string;
  ref: string;
  /** The planned pick-up; a partner delivery's promised day */
  day: string;
  /** Null for a partner delivery */
  status: TripStatus | null;
  /** The haulier confirmed its transport order; a partner delivery has nothing to confirm */
  confirmed: boolean;
}

// A read only, kept apart from haulier.repository (whose profile writes run in a transaction) so the
// lock-order rule that looks for transactions over trips does not mistake it for one.
export const haulierOpenWorkRepository = {
  /**
   * The trips not done and not cancelled, and the partner deliveries not done, of these hauliers (null: of every one), by
   * day: what still runs with a blocked haulier (Council Outlay 16, F3). The two are the rules of openTrips and openLegs.
   */
  async openWorkOf(companyId: string, haulierCustomerIds: string[] | null): Promise<OpenWorkItem[]> {
    if (haulierCustomerIds && !haulierCustomerIds.length) return [];
    const t = truckingTripTable;
    const leg = truckingLegTable;
    const c = truckingConsignmentTable;
    const of = (column: AnyColumn) => (haulierCustomerIds ? inArray(column, haulierCustomerIds) : isNotNull(column));
    const [trips, legs] = await Promise.all([
      db
        .select({ id: t.id, haulierId: t.haulierCustomerId, ref: t.ref, day: t.plannedPickupDate, status: t.status, confirmedAt: t.confirmedAt })
        .from(t)
        .where(and(eq(t.companyId, companyId), of(t.haulierCustomerId), isNull(t.deletedAt), notInArray(t.status, ["DONE", "CANCELLED"])))
        .orderBy(asc(t.plannedPickupDate), asc(t.ref)),
      db
        .select({ id: c.id, haulierId: sql<string>`${leg.haulierCustomerId}`, ref: c.ref, day: sql<string>`coalesce(${c.promisedDate}, ${c.pickupDate})::text` })
        .from(leg)
        .innerJoin(c, and(eq(c.id, leg.consignmentId), eq(c.companyId, companyId)))
        .where(and(eq(leg.companyId, companyId), of(leg.haulierCustomerId), isNull(leg.tripId), isNull(leg.deletedAt), ne(leg.status, "DONE"), isNull(c.deletedAt), ne(c.status, "CANCELLED")))
        .orderBy(asc(c.ref)),
    ]);
    return [
      ...trips.map(({ confirmedAt, ...x }): OpenWorkItem => ({ ...x, kind: "TRIP", confirmed: !!confirmedAt })),
      ...legs.map((x): OpenWorkItem => ({ ...x, kind: "DELIVERY", status: null, confirmed: true })),
    ].sort((a, b) => a.day.localeCompare(b.day) || a.ref.localeCompare(b.ref));
  },

  /**
   * Whether the haulier still has an order of ours running: one it confirmed (also one whose confirmation our own change
   * cleared, kept on the order's copy while its last answer there is the Confirm: lib/orderCopies confirmationKept), or
   * whose goods it took all the same (picked up, or the run left), not cancelled, whose run has not arrived or whose
   * delivery has no POD yet - or a partner delivery without its POD. A blocked haulier keeps the portal until then (D25
   * (c)). An order sent and never confirmed is new work: the haulier can no longer confirm it (publicOrder.service
   * assertConfirmable), so it holds no session. "Done" is the portal's own (portalOrder.service isDone). The SQL twin of
   * lib/haulierOpenWork orderRunning.
   */
  async hasRunningOrder(companyId: string, haulierCustomerId: string): Promise<boolean> {
    const out = await db.execute(sql`
      SELECT EXISTS (
        SELECT 1 FROM trucking_trip t
        WHERE t.company_id = ${companyId} AND t.haulier_customer_id = ${haulierCustomerId} AND t.deleted_at IS NULL AND t.cancelled_at IS NULL
          AND t.order_sent_at IS NOT NULL
          AND (t.confirmed_at IS NOT NULL OR (t.rejected_at IS NULL AND (t.departed_at IS NOT NULL
            OR coalesce((
              SELECT x.e->>'confirmedAt' IS NOT NULL FROM jsonb_array_elements(t.order_copies) WITH ORDINALITY AS x(e, n)
              WHERE x.e->>'confirmedAt' IS NOT NULL OR x.e->>'rejectedAt' IS NOT NULL ORDER BY x.n DESC LIMIT 1), false)
            OR EXISTS (
            SELECT 1 FROM trucking_consignment p
            WHERE p.company_id = t.company_id AND p.trip_id = t.id AND p.deleted_at IS NULL AND p.cancelled_at IS NULL AND p.picked_up_at IS NOT NULL))))
          AND CASE WHEN t.kind IN ('PICKUP_RUN', 'LINEHAUL') THEN t.arrived_at IS NULL
            ELSE EXISTS (
              SELECT 1 FROM trucking_consignment c
              WHERE c.company_id = t.company_id AND c.deleted_at IS NULL AND c.cancelled_at IS NULL AND c.pod_received_at IS NULL
                AND (c.trip_id = t.id OR c.id IN (SELECT g.consignment_id FROM trucking_leg g WHERE g.company_id = t.company_id AND g.trip_id = t.id AND g.deleted_at IS NULL)))
            END
        UNION ALL
        SELECT 1 FROM trucking_leg g JOIN trucking_consignment c ON c.id = g.consignment_id AND c.company_id = g.company_id
        WHERE g.company_id = ${companyId} AND g.haulier_customer_id = ${haulierCustomerId} AND g.deleted_at IS NULL AND g.trip_id IS NULL
          AND g.kind = 'DELIVERY' AND g.status <> 'OPEN' AND c.deleted_at IS NULL AND c.cancelled_at IS NULL AND c.pod_received_at IS NULL
      ) AS running`);
    return (out.rows[0] as { running: boolean }).running;
  },

  /** How many invoices of each haulier are unpaid (credit notes are not: nothing is paid to the haulier for one). */
  async unpaidInvoicesOf(companyId: string): Promise<Map<string, number>> {
    const i = truckingHaulierInvoiceTable;
    const [trackingSince, invoices] = await Promise.all([
      haulierInvoiceRepository.paymentTrackingSince(),
      db
        .select({ haulierId: i.haulierCustomerId, kind: i.kind, status: i.status, paidOn: i.paidOn, approvedAt: i.approvedAt })
        .from(i)
        .where(and(eq(i.companyId, companyId), eq(i.kind, "INVOICE"), isNull(i.deletedAt), ne(i.status, "REJECTED"), isNull(i.paidOn))),
    ]);
    const out = new Map<string, number>();
    for (const inv of invoices) if (countsAsUnpaid(inv, trackingSince)) out.set(inv.haulierId, (out.get(inv.haulierId) ?? 0) + 1);
    return out;
  },

  /** What the haulier still has open in the company: trips, partner deliveries and invoices (HaulierOpenWorkCounts). */
  async openWork(companyId: string, haulierCustomerId: string): Promise<HaulierOpenWorkCounts> {
    const t = truckingTripTable;
    const leg = truckingLegTable;
    const c = truckingConsignmentTable;
    const i = truckingHaulierInvoiceTable;
    const li = truckingHaulierInvoiceLineTable;
    const trackingSince = await haulierInvoiceRepository.paymentTrackingSince();
    // Not on an invoice: no live line on an invoice not rejected, as month-end's accrual reads it (reports.repository
    // accrualSources). What is on one counts among the invoices until it is paid.
    const notInvoiced = (kind: "TRIP" | "PARTNER_LEG", id: AnyColumn): SQL =>
      notExists(
        db
          .select({ one: sql`1` })
          .from(li)
          .innerJoin(i, eq(i.id, li.invoiceId))
          .where(
            and(
              eq(li.companyId, companyId),
              eq(li.targetKind, kind),
              eq(li.targetId, id),
              eq(li.live, true),
              eq(li.credit, false),
              isNull(li.deletedAt),
              isNull(i.deletedAt),
              ne(i.status, "REJECTED"),
            ),
          ),
      );
    const [[trips], [legs], invoices, [doneTrips], [doneLegs]] = await Promise.all([
      db
        .select({ n: count() })
        .from(t)
        .where(and(eq(t.companyId, companyId), eq(t.haulierCustomerId, haulierCustomerId), isNull(t.deletedAt), notInArray(t.status, ["DONE", "CANCELLED"]))),
      db
        .select({ n: count() })
        .from(leg)
        .innerJoin(c, and(eq(c.id, leg.consignmentId), eq(c.companyId, companyId)))
        .where(
          and(
            eq(leg.companyId, companyId),
            eq(leg.haulierCustomerId, haulierCustomerId),
            isNull(leg.tripId),
            isNull(leg.deletedAt),
            ne(leg.status, "DONE"),
            isNull(c.deletedAt),
            ne(c.status, "CANCELLED"),
          ),
        ),
      // Those not rejected and not noted paid or settled; which of them count is countsAsUnpaid's (a few rows a haulier).
      db
        .select({ kind: i.kind, status: i.status, paidOn: i.paidOn, approvedAt: i.approvedAt })
        .from(i)
        .where(and(eq(i.companyId, companyId), eq(i.haulierCustomerId, haulierCustomerId), isNull(i.deletedAt), ne(i.status, "REJECTED"), isNull(i.paidOn))),
      // What its invoice can still be entered for (haulierInvoice.service's lines): a trip done, or a full truck
      // cancelled with a haulier cancellation charge (lib/tripCharges invoiceableCancelled). Work older than the
      // payment tracking may have been invoiced outside the app and does not hold the delete.
      db
        .select({ n: count() })
        .from(t)
        .where(
          and(
            eq(t.companyId, companyId),
            eq(t.haulierCustomerId, haulierCustomerId),
            isNull(t.deletedAt),
            trackingSince ? gte(t.createdAt, trackingSince) : undefined,
            or(
              and(isNull(t.cancelledAt), eq(t.status, "DONE"), isNotNull(t.buy)),
              and(isNotNull(t.cancelledAt), eq(t.kind, "FTL"), sql`${t.charges}->>'kind' = 'CANCELLED'`, sql`jsonb_typeof(${t.charges}->'haulier') = 'object'`),
            ),
            notInvoiced("TRIP", t.id),
          ),
        ),
      // A partner delivery delivered, of a booking not cancelled.
      db
        .select({ n: count() })
        .from(leg)
        .innerJoin(c, and(eq(c.id, leg.consignmentId), eq(c.companyId, companyId)))
        .where(
          and(
            eq(leg.companyId, companyId),
            eq(leg.haulierCustomerId, haulierCustomerId),
            eq(leg.kind, "DELIVERY"),
            isNull(leg.tripId),
            isNull(leg.deletedAt),
            eq(leg.status, "DONE"),
            isNotNull(leg.buy),
            isNull(c.deletedAt),
            isNull(c.cancelledAt),
            trackingSince ? gte(leg.createdAt, trackingSince) : undefined,
            notInvoiced("PARTNER_LEG", leg.id),
          ),
        ),
    ]);
    return {
      openTrips: Number(trips?.n ?? 0),
      openLegs: Number(legs?.n ?? 0),
      unpaidInvoices: invoices.filter((inv) => countsAsUnpaid(inv, trackingSince)).length,
      notInvoiced: Number(doneTrips?.n ?? 0) + Number(doneLegs?.n ?? 0),
    };
  },
};
