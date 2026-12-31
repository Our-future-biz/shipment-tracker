import type { Tx } from "../db/db";
import { FILING_NAMES, taskOfFiling } from "../lib/masterJobFilings";
import { masterJobFilingRepository } from "../repositories/masterJobFiling.repository";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";
import { shipmentTaskRepository } from "../repositories/shipmentTask.repository";
import type { MasterJobFilingRecord } from "../schemas/masterJobFiling.schema";
import type { ShipmentRecord } from "../schemas/shipment.schema";

export type TickedShipment = Pick<ShipmentRecord, "id" | "companyId" | "tradeDirection" | "freightMode" | "department">;

/** Whether a tick set at `at` can be the mark's own: one a person set after it is theirs. */
export const isTickOf = (mark: Pick<MasterJobFilingRecord, "createdAt">, at: Date | null | undefined): boolean => !!at && at <= mark.createdAt;

/** In the shipment's turn: opens again the checklist task this mark ticked on it, with a line in its history saying `why`. */
export async function reopenTickOf(tx: Tx, mark: MasterJobFilingRecord, shipment: TickedShipment, userId: string, why: string): Promise<void> {
  const { id, companyId } = shipment;
  const taskKey = mark.tickedIds.includes(id) ? taskOfFiling(mark.filing, { ...shipment, vgm: "", ams: "pending" }) : null;
  if (!taskKey || !isTickOf(mark, (await shipmentTaskRepository.tickedAmong([id], companyId, taskKey, tx)).get(id))) return;
  if (!(await shipmentTaskRepository.reopen(id, companyId, taskKey, tx))) return;
  await shipmentAuditRepository.create({ companyId, shipmentId: id, userId, field: `task:${taskKey}`, oldValue: "ticked", newValue: `taken back: ${why}` }, tx);
}

/**
 * The shipment leaves the master job: what was sent for that box was not sent for it any more, so the ticks its marks
 * made go too. The marks stay, and no longer answer for them.
 */
export async function reopenTicksOfLeft(tx: Tx, masterJobId: string, mczNumber: string, shipment: TickedShipment, userId: string): Promise<void> {
  for (const mark of await masterJobFilingRepository.list(shipment.companyId, [masterJobId], tx)) {
    if (!mark.tickedIds.includes(shipment.id)) continue;
    await reopenTickOf(tx, mark, shipment, userId, `taken off ${mczNumber || "its master job"}, where the ${FILING_NAMES[mark.filing]} was marked as sent`);
    await masterJobFilingRepository.forgetTick(tx, mark.id, shipment.companyId, shipment.id);
  }
}
