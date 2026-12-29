import type { interfaces } from "@/lib/api/client";
import { normalizeContainerNumber } from "@/lib/container";

type Difference = interfaces.MasterJobContainerDifference;

const FIELD = { containerNumber: "number", sealNumber: "seal", type: "type" } as const;

/**
 * What a container a master job gave to a shipment has otherwise there, in words: on the master job, naming the
 * shipment, or on the shipment (`masterJob`: the master job's number), saying what the master job has.
 */
export function containerDifferenceText({ containerNumber, jobNumber, removed, changes }: Difference, masterJob?: string): string {
  const other = masterJob ?? jobNumber;
  if (removed) return masterJob ? `${containerNumber}: given by ${masterJob}, no longer on this shipment` : `${jobNumber}: no longer has this container`;
  const values = changes.map((c) => `${FIELD[c.field]} ${(masterJob ? c.onMasterJob : c.onShipment) || "none"}`).join(", ");
  if (!masterJob) return `${other}: ${values}`;
  // Named by the number it has here, which is the one the row shows; one emptied here by the master job's.
  const here = changes.find((c) => c.field === "containerNumber")?.onShipment || containerNumber;
  return `${here}: on ${other} ${values}`;
}

/** The differences of one container of the master job, by its number there. */
export const differencesOf = (differences: readonly Difference[], containerNumber: string): Difference[] =>
  differences.filter((d) => normalizeContainerNumber(d.containerNumber) === normalizeContainerNumber(containerNumber));
