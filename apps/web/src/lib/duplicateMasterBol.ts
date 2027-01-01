import { isAPIError } from "@/lib/api/client";

/** The other master job that has the Master B/L typed or copied here, when that is what the save asks about. */
export function duplicateMasterBol(err: unknown): { id: string; mczNumber: string } | null {
  if (!isAPIError(err)) return null;
  const other = (err.details as { duplicateMasterBol?: { id: string; mczNumber: string } } | undefined)?.duplicateMasterBol;
  return other?.mczNumber ? other : null;
}
