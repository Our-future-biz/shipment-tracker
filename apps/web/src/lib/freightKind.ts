import { isDeliveryDated } from "./deliveryDated";

export type FreightKind = "sea" | "air" | "rail" | "road";

/**
 * How a job travels. The server decides the same way (lib/trackingEvents freightKindOf): a Trucking job
 * (Domestic, or of the Road Department) or one whose Freight Mode says road goes by road.
 */
export function freightKindOf(tradeDirection?: string | null, freightMode?: string | null, department?: string | null): FreightKind {
  const mode = (freightMode ?? "").trim();
  if (isDeliveryDated({ tradeDirection, department }) || /road/i.test(mode)) return "road";
  if (/^air/i.test(mode)) return "air";
  if (/^rail/i.test(mode)) return "rail";
  return "sea";
}

/**
 * Whether a job's Cargo Details lines are held against its House B/L's figures (owner's answer 22 Nov): only on a
 * sea Consolidation with containers, whose container is the master's box, its figures the whole box's. A road
 * consolidation (Trucking's LTL jobs, roadJob.service), an air one or a sea one with no container has no
 * master's box: its lines are checked as before - its container's figures, or its own Colli, Total Weight and
 * Total Volume (review of system-23). The load type read in any case, as the server reads it (jobNumber same()),
 * how the job travels as everywhere on the page (freightKindOf); `containers`: the job's saved containers.
 */
export function heldToHouseBl(
  s: { loadType?: string | null; tradeDirection?: string | null; freightMode?: string | null; department?: string | null },
  containers: number,
): boolean {
  return (s.loadType ?? "").trim().toLowerCase() === "consolidation" && freightKindOf(s.tradeDirection, s.freightMode, s.department) === "sea" && containers > 0;
}
