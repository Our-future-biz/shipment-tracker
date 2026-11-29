import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { warehouseStatesService } from "../services/warehouseStates.service";
import type { ShipmentWarehouseState } from "../services/warehouseState";

interface WarehouseStatesRequest {
  /** The shipments asked about; ids that are not uuids are left out. */
  shipmentIds: string[] & MaxLen<2000>;
  /**
   * Also ask the release's prepayment stop for each shipment the lines call ready for pick-up (Test
   * Council S5-01): one call to Invoicing per such shipment, so only a caller asking about one or a
   * few sets it (the customer's page). Left out, `payment` answers "not_asked".
   */
  checkPayment?: boolean;
}

interface WarehouseStatesResponse {
  /** One line per shipment that has a live gate record; the others have none. */
  states: ShipmentWarehouseState[];
  /** The company works in Warehouse Concept (switched, and its cut-over day has come): only then is this its real warehouse. */
  switched: boolean;
  /** The company's tolerance on weight and volume, in percent (a remeasurement beyond it is a variance). */
  tolerancePct: number;
}

// Internal API of the warehouse for Co-Loading and the job's Costs (Owl Council 2, T14 / F4 / F7):
// where each shipment's cargo stands - expected, at the gate, received, short, released - what the
// warehouse measured, and storage past free time, read from its live gate record.
// READ ONLY. The company is the caller's, never the request's.
export const _internalWarehouseStates = api(
  { expose: false, auth: true, method: "POST", path: "/internal/warehouse-concept/states" },
  async ({ shipmentIds, checkPayment }: WarehouseStatesRequest): Promise<WarehouseStatesResponse> => {
    return warehouseStatesService.forShipments(getAuthData()!.companyID, shipmentIds, checkPayment === true);
  },
);
