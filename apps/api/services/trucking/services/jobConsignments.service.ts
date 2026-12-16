import { businessDay } from "../../../lib/businessDate";
import { isUuid } from "../../../lib/uuid";
import { truckingOpen } from "../lib/switchOver";
import { consignmentRepository } from "../repositories/consignment.repository";
import { truckingSwitchService } from "./truckingSwitch.service";
import type { TruckingConsignmentRecord } from "../schemas/truckingConsignment.schema";

/** A consignment of a job that Trucking has not finished with: in work, or delivered and not billed yet. */
export interface LiveJobConsignment {
  ref: string;
  customerId: string;
  customerName: string;
  /** Delivered (or its POD in) but not Ready to bill yet; false while it is still in work */
  delivered: boolean;
}

/**
 * Whether Shipments still has to wait for this consignment, and how: in work (not cancelled, not delivered) holds a
 * job's cancel and a new customer; delivered but not Ready to bill (DELIVERED, POD_RECEIVED) holds only a new customer,
 * as it would be billed at the old customer's price. Cancelled and Ready to bill ones (READY_TO_BILL is the last
 * status: its selling lines are on the job) hold nothing. Pure.
 */
export function heldBy(c: Pick<TruckingConsignmentRecord, "cancelledAt" | "deliveredAt" | "readyToBillAt">): "work" | "delivered" | null {
  if (c.cancelledAt || c.readyToBillAt) return null;
  return c.deliveredAt ? "delivered" : "work";
}

// What Shipments asks before it cancels a job or gives it another customer: the job's consignments
// Trucking has not finished with. Trucking does not hear a job's cancel or a customer change, so
// Shipments refuses them while one is left (lib/truckingHold in Shipments decides which hold what).
class JobConsignmentsService {
  async liveOf(companyId: string, shipmentId: string): Promise<LiveJobConsignment[]> {
    if (!isUuid(shipmentId)) return [];
    // Only a company working in Trucking today holds a job: switched Off again after its pilot (or before its
    // cut-over day) nobody but a superadmin could reach the consignment to cancel it, and a proof of concept
    // must not block work in Shipments (CLAUDE.md). Its switch is the only read then.
    if (!truckingOpen(await truckingSwitchService.of(companyId), businessDay(new Date()))) return [];
    const rows = await consignmentRepository.list(companyId, { shipmentId });
    return rows
      .map((c) => ({ c, held: heldBy(c) }))
      .filter((x) => x.held !== null)
      .map(({ c, held }) => ({ ref: c.ref, customerId: c.customerId, customerName: c.customerName, delivered: held === "delivered" }))
      .sort((a, b) => a.ref.localeCompare(b.ref));
  }
}

export const jobConsignmentsService = new JobConsignmentsService();
