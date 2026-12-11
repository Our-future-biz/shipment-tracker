import log from "encore.dev/log";
import { shipments } from "~encore/clients";
import type { ServiceActor } from "../../../lib/outbox/serviceIdentity";
import { MRN_FROM_SHIPMENT } from "./overrideCustoms";

/**
 * Who set the shipment to cleared, as the Customs line names them: "<name> (Shipments)", or
 * "Shipments" when its history does not say. The same for the customs follow and for a person's
 * "Refresh from shipment" (WC-1558). Asked as `authData` (the service identity) when given.
 */
export async function clearedBy(shipmentId: string, authData?: ServiceActor): Promise<string> {
  try {
    const { name } = await shipments._internalCustomsClearedBy({ shipmentId }, authData ? { authData } : undefined);
    return name ? `${name} (${MRN_FROM_SHIPMENT})` : MRN_FROM_SHIPMENT;
  } catch (err) {
    log.warn(err, "warehouse: who cleared the shipment could not be read", { shipmentId });
    return MRN_FROM_SHIPMENT;
  }
}
