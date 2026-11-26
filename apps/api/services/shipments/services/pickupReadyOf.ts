import log from "encore.dev/log";
import { warehouseConcept } from "~encore/clients";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";

/**
 * Whether the shipment's cargo is ready for pick-up in the company's warehouse (Owl Council 2, S9):
 * in, nothing but the driver's PIN left to check. Read from Warehouse Concept only once the company
 * works in it live (switched, its cut-over day come): a prototype's records never reach a customer.
 * Asked as the company's service identity - the customer's page has no login. Not knowing is
 * "not ready": the page is never failed for it.
 */
export async function pickupReadyOf(shipmentId: string, companyId: string): Promise<boolean> {
  try {
    const { states, switched } = await warehouseConcept._internalWarehouseStates({ shipmentIds: [shipmentId] }, { authData: await serviceActor(companyId) });
    return switched && states.some((s) => s.shipmentId === shipmentId && s.state === "ready");
  } catch (err) {
    log.warn(err, "customer page: the warehouse state not read", { shipmentId });
    return false;
  }
}
