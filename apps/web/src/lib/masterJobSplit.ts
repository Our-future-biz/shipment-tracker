import type { interfaces } from "@/lib/api/client";

/**
 * What to say before a shipment is billed while its master job's costs are not split to its shipments, or changed since
 * (owner's decision of 25 Dec 2026: warned of, never stopped); null when there is nothing to say. A billed shipment gets
 * no part of a split processed later, and keeps the one it has.
 */
export function splitStandingWarning(mczNumber: string | null | undefined, standing: interfaces.MasterJobSplitStanding | undefined): string | null {
  const master = mczNumber ? `master job ${mczNumber}` : "the master job";
  if (standing === "not_processed") {
    return `The costs of ${master} are not split to its shipments yet: a job billed before that gets no share of them, and the other shipments carry it. Press Process the split on its Costs Breakdown first`;
  }
  if (standing === "out_of_date") {
    return `The costs or shipments of ${master} changed after its split: a job billed now keeps the share it has. Press Process the split on its Costs Breakdown first`;
  }
  return null;
}
