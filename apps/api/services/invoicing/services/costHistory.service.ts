import { randomUUID } from "node:crypto";
import log from "encore.dev/log";
import { getAuthData } from "~encore/auth";
import { masterJobCostsChanged, shipmentCostsChanged, type MasterJobCostChange, type ShipmentCostChange } from "../topics";

/** A change to tell: `id` only where the same write may be sent twice (a line added again after a lost answer). */
export type CostChange = Omit<ShipmentCostChange, "id"> & { id?: string };

/**
 * Tells the shipment's History what a person changed on its Costs Breakdown (fault 25), after the write has committed.
 * One that reads the same before and after is no change. Never throws: the money is saved, and a line missing from
 * the History is no reason to say it is not.
 */
export async function tellCostHistory(companyId: string, shipmentId: string, changes: readonly CostChange[]): Promise<void> {
  const told = changes.filter((c) => c.before !== c.after).map((c) => ({ ...c, id: c.id ?? randomUUID() }));
  if (!told.length) return;
  try {
    const userId = getAuthData()?.userID;
    if (!userId) {
      log.warn("a cost change was not written to the shipment's history: no user", { companyId, shipmentId });
      return;
    }
    await shipmentCostsChanged.publish({ companyId, shipmentId, userId, changedAt: new Date().toISOString(), changes: told });
  } catch (err) {
    log.error(err, "a cost change could not be written to the shipment's history", { companyId, shipmentId });
  }
}

/** The same for a master job's costs and its history: after the write has committed, and it never throws. */
export async function tellMasterJobCostHistory(companyId: string, masterJobId: string, changes: readonly Omit<MasterJobCostChange, "id">[]): Promise<void> {
  const told = changes.filter((c) => c.before !== c.after).map((c) => ({ ...c, id: randomUUID() }));
  if (!told.length) return;
  try {
    const userId = getAuthData()?.userID;
    if (!userId) {
      log.warn("a cost change was not written to the master job's history: no user", { companyId, masterJobId });
      return;
    }
    await masterJobCostsChanged.publish({ companyId, masterJobId, userId, changedAt: new Date().toISOString(), changes: told });
  } catch (err) {
    log.error(err, "a cost change could not be written to the master job's history", { companyId, masterJobId });
  }
}
