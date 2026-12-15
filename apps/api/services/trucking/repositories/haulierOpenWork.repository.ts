import { and, count, eq, isNull, ne, notInArray } from "drizzle-orm";
import { db } from "../db/db";
import { truckingConsignmentTable, truckingLegTable, truckingTripTable } from "../schemas/truckingConsignment.schema";
import { truckingHaulierInvoiceTable } from "../schemas/haulierInvoice.schema";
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
}

// A read only, kept apart from haulier.repository (whose profile writes run in a transaction) so the
// lock-order rule that looks for transactions over trips does not mistake it for one.
export const haulierOpenWorkRepository = {
  /** What the haulier still has open in the company: trips, partner deliveries and invoices (HaulierOpenWorkCounts). */
  async openWork(companyId: string, haulierCustomerId: string): Promise<HaulierOpenWorkCounts> {
    const t = truckingTripTable;
    const leg = truckingLegTable;
    const c = truckingConsignmentTable;
    const i = truckingHaulierInvoiceTable;
    const [[trips], [legs], invoices, trackingSince] = await Promise.all([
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
      haulierInvoiceRepository.paymentTrackingSince(),
    ]);
    return {
      openTrips: Number(trips?.n ?? 0),
      openLegs: Number(legs?.n ?? 0),
      unpaidInvoices: invoices.filter((inv) => countsAsUnpaid(inv, trackingSince)).length,
    };
  },
};
