import { api } from "encore.dev/api";
import { pickupPlatesService, type PickupJobPlate } from "../services/pickupPlates.service";

interface PickupPlatesRequest {
  /** The company, as a shipment can also be read without a login (a subscription, a cron). */
  companyId: string;
  /** The shipments asked about; ids that are not uuids are left out. */
  shipmentIds: string[];
}

interface PickupPlatesResponse {
  /** Every asked shipment that has a live Warehouse position, with its plate ("" when the Warehouse has none). */
  jobs: PickupJobPlate[];
}

/**
 * Internal API of the normal Warehouse's pick-up plates (warehouse service, pickupPlates): for the
 * jobs whose live pick-up is the Warehouse's (owner decision Q17), the plate the cargo left with at the
 * WH release, else the Warehouse pick-up's plates - not the stale normal pick-up (mock council C2).
 * READ ONLY.
 */
export const _internalPickupPlates = api(
  { expose: false, auth: false, method: "POST", path: "/internal/warehouse/pickup-plates" },
  async ({ companyId, shipmentIds }: PickupPlatesRequest): Promise<PickupPlatesResponse> => ({
    jobs: await pickupPlatesService.forShipments(shipmentIds, companyId),
  }),
);
