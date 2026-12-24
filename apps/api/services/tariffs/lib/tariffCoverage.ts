// How far a supplier's tariffs reach (Council Review 5, K12): "Tariffs ending" warns on the last day it
// has one pricing without a gap, not on the soonest end of one version among several. Pure.

import { addDays } from "../../../lib/businessDate";
import type { TariffRecord, TariffVersionRecord } from "../schemas/tariff.schema";

/**
 * The last day active versions price without a gap from `day` on: the latest end among those pricing on
 * the day, carried on by every version that starts by the next day after it; null as soon as one never ends,
 * and null when none prices on the day. Pure.
 */
export function coveredUntil(versions: readonly Pick<TariffVersionRecord, "status" | "validFrom" | "validTo">[], day: string): string | null {
  const active = versions.filter((v) => v.status === "active");
  let end = "";
  let reach = day;
  for (;;) {
    // Past the first round only versions ending after `end` touch, so each round reaches further.
    const touching = active.filter((v) => (v.validFrom ?? "") <= reach && (v.validTo === null || v.validTo >= (end ? addDays(end, 1) : day)));
    if (touching.some((v) => v.validTo === null)) return null;
    const furthest = touching.map((v) => v.validTo!).sort().at(-1);
    if (!furthest) return end || null;
    end = furthest;
    reach = addDays(end, 1);
  }
}

type CoverageVersion = Pick<TariffVersionRecord, "tariffId" | "status" | "validFrom" | "validTo">;

// What of a supplier's service a tariff prices, each part of it ending on its own: a rail tariff a port and
// direction, a collections tariff a freight. An ocean tariff's ports are in its rates, so it is a part itself.
function partsOf(t: Pick<TariffRecord, "id" | "mode" | "ports" | "directions" | "freightModes">): string[] {
  if (t.mode === "rail") return t.ports.flatMap((port) => t.directions.map((direction) => `${port}|${direction}`));
  if (t.mode === "collection") return t.freightModes;
  return [t.id];
}

/**
 * The last day a supplier's tariffs price everything they price on `day` without a gap: the soonest end among
 * its ports and directions (or freights, or ocean tariffs), so one that ends is not hidden behind another that
 * goes on. Null when none of them ends, and when nothing prices on the day. Pure.
 */
export function supplierCoveredUntil(
  tariffs: readonly Pick<TariffRecord, "id" | "mode" | "ports" | "directions" | "freightModes">[],
  versions: readonly CoverageVersion[],
  day: string,
): string | null {
  const byPart = new Map<string, CoverageVersion[]>();
  for (const t of tariffs) {
    const own = versions.filter((v) => v.tariffId === t.id);
    for (const part of partsOf(t)) byPart.set(part, [...(byPart.get(part) ?? []), ...own]);
  }
  const ends = [...byPart.values()].map((part) => coveredUntil(part, day)).filter((end): end is string => end !== null);
  return ends.sort()[0] ?? null;
}
