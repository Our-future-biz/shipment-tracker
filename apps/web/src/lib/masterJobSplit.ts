import type { interfaces } from "@/lib/api/client";

/** Whether a shipment's buying costs hold a share of its master job's split. */
export const carriesShare = (costs: readonly Pick<interfaces.InvoiceCostItem, "sourceMasterJobRef">[], masterJobId: string | null | undefined): boolean =>
  !!masterJobId && costs.some((c) => c.sourceMasterJobRef?.startsWith(`master:${masterJobId.toLowerCase()}:`));

/** Said where the standing could not be read: nothing said would look like a split in order. */
export const SPLIT_NOT_CHECKED = "Whether the master job's costs are split to this job could not be checked.";

/**
 * What to say before a shipment is billed while its master job's costs are not split to its shipments, or changed since
 * (owner's decision of 25 Dec 2026: warned of, never stopped); null when there is nothing to say. A billed shipment gets
 * no part of a split processed later, and keeps the one it has. `hasShare`: whether the shipment carries a share now
 * (carriesShare); one linked after the split has none to keep (fault 54). Undefined: not known.
 */
export function splitStandingWarning(mczNumber: string | null | undefined, standing: interfaces.MasterJobSplitStanding | undefined, hasShare?: boolean): string | null {
  const master = mczNumber ? `master job ${mczNumber}` : "the master job";
  if (standing === "not_processed") {
    return `The costs of ${master} are not split to its shipments yet: a job billed before that gets no share of them, and the other shipments carry it. Press Process the split on its Costs Breakdown first`;
  }
  if (standing === "out_of_date" && hasShare === false) {
    return `The costs or shipments of ${master} changed after its split, and this job carries no share of them: billed now it gets none, and the other shipments carry it. Press Process the split on its Costs Breakdown first`;
  }
  if (standing === "out_of_date") {
    return `The costs or shipments of ${master} changed after its split: a job billed now keeps the share it has. Press Process the split on its Costs Breakdown first`;
  }
  return null;
}
