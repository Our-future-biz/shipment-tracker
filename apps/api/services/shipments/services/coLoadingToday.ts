import log from "encore.dev/log";
import { businessDay } from "../../../lib/businessDate";
import { dueDatesOf, dueFor, overdueSteps } from "../lib/coLoadingChecklistDue";
import { checklistFor, checklistOf } from "../lib/coLoadingLog";
import { checklistProgress, hubDue, hubState, missingInHub, toComeIn } from "../lib/coLoadingToday";
import { coLoadingAgentQueueRepository } from "../repositories/coLoadingAgentQueue.repository";
import { coLoadingLogRepository } from "../repositories/coLoadingLog.repository";
import { coLoadingSettingRepository } from "../repositories/coLoadingSetting.repository";
import { warehouseStatesOf } from "./coLoadingWarehouseFacts";

// What the morning view adds to the board and a sailing's own page (Council Outlay 19, K4, K6, K11). Each is best effort: one
// that cannot be read is left out - no such mark is shown, and no 0 stands for "not known".

interface Box {
  id: string;
  stage: string;
  cutoffDate: string | null;
  direction: string;
  rows: readonly { shipmentId: string; counted: boolean; loadState?: string | null }[];
}

const quietly = async <T>(what: string, read: () => Promise<T>): Promise<T | null> => {
  try {
    return await read();
  } catch (err) {
    log.warn(err, `Co-Loading: ${what} could not be counted; it is left out`);
    return null;
  }
};

/**
 * How much of each box's cargo is not in the hub, for the sailings whose cut-off is near or passed (hubDue). Our own warehouse is asked
 * about export cargo not marked Loaded or Short-shipped, once for all of them; while it does not answer, those boxes are left out.
 */
export async function inHubOf(boxes: readonly Box[], today = businessDay(new Date())): Promise<Map<string, { missing: number; of: number }>> {
  const due = boxes.filter((b) => hubDue(b, today));
  const toAsk = (b: Box) => (b.direction === "export" ? b.rows.filter(toComeIn).map((r) => r.shipmentId) : []);
  const ids = due.flatMap(toAsk);
  const warehouse = ids.length > 0 ? await warehouseStatesOf(ids) : null;
  const states = new Map((warehouse?.states ?? []).map((w) => [w.shipmentId, hubState(w)!]));
  return new Map(due.filter((b) => toAsk(b).length === 0 || warehouse?.shown).map((b) => [b.id, missingInHub(b.rows, states)]));
}

/** How far the checklists of these sailings are, by sailing, with the steps that are overdue (Council Outlay 19, K13); none named where none is. */
export const checklistsOf = (sailings: readonly (Parameters<typeof dueDatesOf>[0] & { id: string; direction: string; stage: string })[], companyId: string, today = businessDay(new Date())): Promise<Map<string, { done: number; of: number; overdue?: string[] }> | null> =>
  quietly("the checklists", async () => {
    const [setting, ticks] = await Promise.all([coLoadingSettingRepository.get(companyId), coLoadingLogRepository.ticksOf(sailings.map((s) => s.id), companyId)]);
    return new Map(
      sailings.map((s) => {
        const steps = checklistFor(setting, s.direction);
        const own = ticks.filter((t) => t.sailingId === s.id);
        const overdue = overdueSteps(checklistOf(steps, own), dueFor(setting, s.direction, steps), dueDatesOf(s), s.stage, today);
        return [s.id, { ...checklistProgress(steps, own), ...(overdue.length > 0 ? { overdue } : {}) }];
      }),
    );
  });

/** How much of its handling agent waits for our answer, by service; a service with nothing waiting is left out. */
export const agentWaitingOf = (companyId: string): Promise<Map<string, number> | null> => quietly("what the handling agents wait for", () => coLoadingAgentQueueRepository.waitingByService(companyId));
