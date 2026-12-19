import { APIError } from "encore.dev/api";
import { businessDay } from "../../../lib/businessDate";
import { isUuid } from "../../../lib/uuid";
import type { TruckingCargoClaimTag, TruckingClaimConsignment } from "../interfaces/interfaces";
import { claimModeOf } from "../lib/claimTimeLimits";
import { claimFactsByJob, claimSignals } from "../lib/managersCockpitClaims";
import { shipmentRepository } from "../repositories/shipment.repository";
import { shipmentClaimRepository } from "../repositories/shipmentClaim.repository";
import { claimTimeLimitsService } from "./claimTimeLimits.service";

// The open cargo claims of Trucking's consignments (Council Outlay 16, step 3): the rule of Shipments →
// Managers (lib/managersCockpitClaims), with the deadlines counted from the consignment's own delivery.
// Road jobs only: on a sea or air job the claim is the ocean or air carrier's, not the haulier's. READ ONLY.
//
// BY INTENT the two pages can name different dates for one claim: Trucking → Managers counts the notice
// deadline from the day THIS consignment was delivered, Shipments → Managers from the job's own Actual
// Delivery Date. On a job with several consignments delivered on different days they differ, and each is
// right for its reader: the haulier answers for its own delivery, the job for the day it calls delivered.

/** The Prague day a consignment was delivered; null for none. A value that is no moment is refused: no deadline is counted from a guess. */
function deliveredDay(deliveredAt: string | null | undefined): string | null {
  if (!deliveredAt) return null;
  const at = new Date(deliveredAt);
  if (Number.isNaN(at.getTime())) throw APIError.invalidArgument("A consignment's delivery time is not a valid date and time");
  return businessDay(at);
}

class TruckingCargoClaimsService {
  async of(companyId: string, consignments: readonly TruckingClaimConsignment[], holidays: readonly string[], now = new Date()): Promise<TruckingCargoClaimTag[]> {
    // Read first, so a malformed delivery time is refused before anything is looked up.
    const asked = consignments.filter((c) => isUuid(c.shipmentId)).map((c) => ({ id: c.id, shipmentId: c.shipmentId, deliveredDay: deliveredDay(c.deliveredAt) }));
    const rows = await shipmentClaimRepository.openCargoClaimsByShipmentIds(companyId, [...new Set(asked.map((c) => c.shipmentId))]);
    const byJob = claimFactsByJob(rows);
    if (!byJob.size) return [];
    const [jobs, limits] = await Promise.all([shipmentRepository.claimJobsByIds(companyId, [...byJob.keys()]), claimTimeLimitsService.of(companyId)]);
    const roadJobs = new Map(jobs.filter((j) => claimModeOf(j) === "road").map((j) => [j.id, j]));
    const today = businessDay(now);
    return asked.flatMap((c) => {
      const job = roadJobs.get(c.shipmentId);
      if (!job) return [];
      const delivered = { ...job, actualDeliveryDate: c.deliveredDay, actualArrival: null };
      return (byJob.get(job.id) ?? []).flatMap((claim) =>
        claimSignals(delivered, { byJob: new Map([[job.id, [claim]]]), limits }, today, holidays).map(({ text, urgent }) => ({ consignmentId: c.id, claimId: claim.id, text, urgent })),
      );
    });
  }
}

export const truckingCargoClaimsService = new TruckingCargoClaimsService();
