import log from "encore.dev/log";
import { invoicing } from "~encore/clients";

/**
 * A shipment left these master jobs or was deleted: it gives up its shares of their costs
 * (invoicing), each master job once. Asked a second time when the first fails; a failure doesn't undo
 * what changed the shipments: it is logged, the master job's Costs Breakdown names the shipment that
 * still carries its share, and processing the split there takes it off.
 */
export async function dropSharesOfLeftShipments(masterJobIds: (string | null | undefined)[]): Promise<void> {
  for (const masterJobId of new Set(masterJobIds.filter((id): id is string => !!id))) {
    const drop = async () => invoicing._internalMasterJobShipmentLeft({ masterJobId });
    try {
      await drop().catch(drop);
    } catch (err) {
      log.error(err, "a shipment that left could not give up its share of the master job's costs", { masterJobId });
    }
  }
}
