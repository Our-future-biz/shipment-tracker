import { getAuthData } from "~encore/auth";
import { serviceActor, type ServiceActor } from "../../../lib/outbox/serviceIdentity";
import { WAREHOUSE_ROLE } from "../../../lib/warehouseRole";

// Who reads a shipment for a floor action (Test Council B2 = S3-01 / X-09). A warehouse account is
// refused by Shipments' exposed endpoints, so a record it opened never followed its shipment and its
// re-weigh was measured against the gate's own figure. What the gate itself needs of the shipment is
// then read as the company's service identity, as the 5-minute follow does; the hand still sees only
// what Warehouse Concept shows. Everybody else reads with their own access, as before.

/** True when the gate reads Shipments itself for this caller, not with the caller's own access. */
export const readsShipmentsAsService = (role: string | null | undefined): boolean => role === WAREHOUSE_ROLE;

/** The identity a floor action reads Shipments as: the service identity for a warehouse account, else undefined (the caller's own). */
export async function shipmentReader(companyId: string): Promise<ServiceActor | undefined> {
  return readsShipmentsAsService(getAuthData()?.role) ? serviceActor(companyId) : undefined;
}
