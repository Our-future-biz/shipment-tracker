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

class TruckingCargoClaimsService {
  async of(companyId: string, consignments: readonly TruckingClaimConsignment[], holidays: readonly string[], now = new Date()): Promise<TruckingCargoClaimTag[]> {
    const asked = consignments.filter((c) => isUuid(c.shipmentId));
    const rows = await shipmentClaimRepository.openCargoClaimsByShipmentIds(companyId, [...new Set(asked.map((c) => c.shipmentId))]);
    const byJob = claimFactsByJob(rows);
    if (!byJob.size) return [];
    const [jobs, limits] = await Promise.all([shipmentRepository.claimJobsByIds(companyId, [...byJob.keys()]), claimTimeLimitsService.of(companyId)]);
    const roadJobs = new Map(jobs.filter((j) => claimModeOf(j) === "road").map((j) => [j.id, j]));
    const today = businessDay(now);
    return asked.flatMap((c) => {
      const job = roadJobs.get(c.shipmentId);
      if (!job) return [];
      const delivered = { ...job, actualDeliveryDate: c.deliveredAt ? businessDay(new Date(c.deliveredAt)) : null, actualArrival: null };
      return (byJob.get(job.id) ?? []).flatMap((claim) =>
        claimSignals(delivered, { byJob: new Map([[job.id, [claim]]]), limits }, today, holidays, "haulier").map(({ text, urgent }) => ({ consignmentId: c.id, claimId: claim.id, text, urgent })),
      );
    });
  }
}

export const truckingCargoClaimsService = new TruckingCargoClaimsService();
