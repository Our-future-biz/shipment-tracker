import { and, count, eq, gte, inArray, isNotNull, isNull, ne, notExists, notInArray, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { db } from "../db/db";
import { truckingConsignmentTable, truckingLegTable, truckingTripTable } from "../schemas/truckingConsignment.schema";
import { truckingHaulierInvoiceLineTable, truckingHaulierInvoiceTable } from "../schemas/haulierInvoice.schema";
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

// A read only, kept apart from haulier.repository (whose profile writes run in a transaction) so the
// lock-order rule that looks for transactions over trips does not mistake it for one.
export const haulierOpenWorkRepository = {
  /** How many trips of these hauliers are not done and not cancelled (Trucking → Managers: what a blocked one still runs). */
  async openTripsOf(companyId: string, haulierCustomerIds: string[]): Promise<number> {
    if (!haulierCustomerIds.length) return 0;
    const t = truckingTripTable;
    const [row] = await db
      .select({ n: count() })
      .from(t)
      .where(and(eq(t.companyId, companyId), inArray(t.haulierCustomerId, haulierCustomerIds), isNull(t.deletedAt), notInArray(t.status, ["DONE", "CANCELLED"])));
    return Number(row?.n ?? 0);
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
