import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import type { CoLoadingWarehouseState } from "../interfaces/interfaces";
import { warehouseStatesOf } from "../services/coLoadingWarehouseFacts";

interface CoLoadingWarehouseStatesRequest {
  shipmentIds: string[] & MaxLen<500>;
}

interface CoLoadingWarehouseStatesResponse {
  /**
   * Whether the column is shown: false when the warehouse did not answer, since a state
   * read from nothing would be false news.
   */
  shown: boolean;
  /** One line per shipment that has a live gate record. */
  states: CoLoadingWarehouseState[];
  /** The warehouse's tolerance on weight and volume, in percent. */
  tolerancePct: number;
}

// Where shipments' cargo stands in our own warehouse (Owl Council 2, T14), read by a job's re-weigh notice on its Costs;
// a sailing's Linked shipments get the same with the box's utilization (BoxUtilization rows' `warehouse`). READ ONLY -
// nothing is written to the warehouse or the sailing. The warehouse not answering leaves the column out; it never fails
// the page.
export const coLoadingWarehouseStates = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/warehouse-states" },
  async ({ shipmentIds }: CoLoadingWarehouseStatesRequest): Promise<CoLoadingWarehouseStatesResponse> => {
    return warehouseStatesOf(shipmentIds);
  },
);
