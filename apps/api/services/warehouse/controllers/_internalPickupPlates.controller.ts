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
 * Internal API of Warehouse's pick-up plates (pickupPlates): for each job with a live position, the
 * plate the cargo left with at the WH release, else its pick-up's plates. READ ONLY.
 */
export const _internalPickupPlates = api(
  { expose: false, auth: false, method: "POST", path: "/internal/warehouse/pickup-plates" },
  async ({ companyId, shipmentIds }: PickupPlatesRequest): Promise<PickupPlatesResponse> => ({
    jobs: await pickupPlatesService.forShipments(shipmentIds, companyId),
  }),
);
