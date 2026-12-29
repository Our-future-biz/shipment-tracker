import log from "encore.dev/log";
import { shipments } from "~encore/clients";
import { PLANNING_VOLUME_SHARE } from "../../../lib/containerCapacity";

// The share of a box's inside volume the company plans to (Owl Council 2, M11): one figure for the
// Co-Loading box meter and the warehouse's stuffing plan. It is the company's Co-Loading setting
// (85 % unless changed), asked of the shipments service and kept for a minute; when it cannot be
// asked, the last one read for the company, and the table's own 85 % when none ever was.

const KEEP_MS = 60_000;
const kept = new Map<string, { share: number; at: number }>();

export async function planningShareFor(companyId: string, now = Date.now()): Promise<number> {
  const hit = kept.get(companyId);
  if (hit && now - hit.at < KEEP_MS) return hit.share;
  let share = PLANNING_VOLUME_SHARE;
  try {
    const { planningVolumePct } = await shipments._internalCoLoadingPlanningShare();
    if (Number.isFinite(planningVolumePct) && planningVolumePct >= 50 && planningVolumePct <= 100) share = planningVolumePct / 100;
  } catch (err) {
    log.warn(err, "the planning share could not be read from Co-Loading — the last one read, or the table's own, is used", { companyId });
    return hit?.share ?? share;
  }
  kept.set(companyId, { share, at: now });
  return share;
}

/** Forgets what is kept (tests). */
export const forgetPlanningShares = () => kept.clear();
