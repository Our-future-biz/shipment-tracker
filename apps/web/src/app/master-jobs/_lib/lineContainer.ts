import type { interfaces } from "@/lib/api/client";
import { normalizeContainerNumber } from "@/lib/container";

// A buying cost of one container only (Council Outlay 17, M5): who is in it. Pure.

type House = interfaces.MasterJobHouseItem;

/** The shipments in a container, each with what of it weighs there; all of them, whole, without one (as the server's housesInContainer). */
export function housesInContainer(containerNumber: string, houses: readonly House[]): House[] {
  if (!containerNumber) return [...houses];
  return houses.flatMap((h) => {
    const part = h.containers?.find((c) => c.containerNumber === containerNumber);
    return part ? [{ ...h, freightTon: part.freightTon }] : [];
  });
}

/** The containers a cost may be of: the master job's, those of its shipments and the one the line has already. */
export function containerChoices(ofMasterJob: readonly string[], houses: readonly House[], now: string): string[] {
  const all = [...ofMasterJob.map(normalizeContainerNumber), ...houses.flatMap((h) => (h.containers ?? []).map((c) => c.containerNumber)), now];
  return [...new Set(all.filter(Boolean))].sort();
}
