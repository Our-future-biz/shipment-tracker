import { isAPIError } from "@/lib/api/client";

export interface MissingContainer {
  containerNumber: string;
  jobNumber: string;
}

/** The shipments a Full Load would leave without a container still on another one, when that is what the save asks about. */
export function missingContainers(err: unknown): MissingContainer[] | null {
  if (!isAPIError(err)) return null;
  const missing = (err.details as { missingOnShipments?: MissingContainer[] } | undefined)?.missingOnShipments;
  return missing?.length ? missing : null;
}
