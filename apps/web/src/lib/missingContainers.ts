import { isAPIError } from "@/lib/api/client";

export interface MissingContainer {
  containerNumber: string;
  jobNumber: string;
}

/** The containers a Full Load would leave on no shipment's list, when that is what the save asks about. */
export function missingContainers(err: unknown): MissingContainer[] | null {
  if (!isAPIError(err)) return null;
  const missing = (err.details as { missingOnShipments?: MissingContainer[] } | undefined)?.missingOnShipments;
  return missing?.length ? missing : null;
}
