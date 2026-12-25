import type { interfaces } from "@/lib/api/client";
import type { TruckingCostTag } from "@/lib/truckingCosts";

const SHARE = "This shipment's share of a master job cost";

/**
 * The tag of a master job's share, or of the selling row it calls for: the master job the share came from (its ref,
 * "master:<masterJobId>:<lineId>"), which is not the one the shipment is on now when it left while billed. `from`: the
 * numbers of those master jobs ("" = deleted), undefined when they could not be read. Null for any other row.
 */
export function masterJobTagOf(
  ref: string | null | undefined,
  shipment: Pick<interfaces.ShipmentItem, "masterJobId" | "masterJobMczNumber">,
  from: readonly interfaces.ShareMasterJob[] | undefined,
): TruckingCostTag | null {
  if (!ref) return null;
  const id = ref.split(":")[1] ?? "";
  const here = !!id && id === shipment.masterJobId;
  const named = from?.find((m) => m.id === id);
  if (!here && named && !named.mczNumber) {
    return { label: "Split from a deleted master job", href: null, title: `${SHARE} that is deleted - it goes once this shipment's invoice is credited` };
  }
  return {
    label: `Split from ${(here ? shipment.masterJobMczNumber : null) || named?.mczNumber || "a master job"}`,
    href: id ? `/master-jobs?open=${id}&tab=costs` : null,
    title: here
      ? `${SHARE} - change it in the master job's Costs Breakdown`
      : `${SHARE} it is no longer on - it stays while this shipment is billed, and goes once its invoice is credited`,
  };
}
