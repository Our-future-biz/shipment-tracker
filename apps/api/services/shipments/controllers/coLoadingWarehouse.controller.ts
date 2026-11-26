import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import log from "encore.dev/log";
import { getAuthData } from "~encore/auth";
import { warehouseConcept } from "~encore/clients";
import { seesConcepts } from "../../../lib/rbac";

interface CoLoadingWarehouseStatesRequest {
  shipmentIds: string[] & MaxLen<500>;
}

/** Where a shipment's cargo stands in the warehouse (warehouseConcept services/warehouseState). */
interface CoLoadingWarehouseState {
  shipmentId: string;
  /** expected | at_gate | received | ready (for pick-up) | short | released */
  state: string;
  /** Received: what the pick-up still waits for, by the release lines' names (Owl Council 2, S9); [] otherwise. */
  waitingFor: string[];
  movementId: string;
  /** The warehouse position's reference (WCZ...). */
  ref: string;
  /** When it got there; null while only expected. */
  at: string | null;
  shortColli: number;
  /** The shipment has more live gate records than this one. */
  more: number;
  /** What the warehouse measured: the latest re-weigh (and whether beyond the tolerance), the remeasured lines' totals. */
  measured: {
    weighedKg: number | null;
    weighedVariancePct: number | null;
    weighedFlagged: boolean;
    remeasured: { colli: number; kg: number; cbm: number } | null;
  };
  /** Storage past free time while the cargo is still here; null otherwise. */
  storage: { chargeableDays: number; estimatedCzk: number } | null;
}

interface CoLoadingWarehouseStatesResponse {
  /**
   * Whether the column is shown at all: the company works in Warehouse Concept, or the caller is who
   * sees the concept modules. Otherwise Warehouse Concept holds no real cargo of the company, and a
   * state read from it would be false news.
   */
  shown: boolean;
  /** One line per shipment that has a live gate record. */
  states: CoLoadingWarehouseState[];
  /** The warehouse's tolerance on weight and volume, in percent. */
  tolerancePct: number;
}

// The "Warehouse" column of a sailing's Linked shipments (Owl Council 2, T14): where each house's
// cargo stands in our own warehouse. READ ONLY - nothing is written to the warehouse or the sailing.
// The warehouse not answering leaves the column out; it never fails the page.
export const coLoadingWarehouseStates = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/warehouse-states" },
  async ({ shipmentIds }: CoLoadingWarehouseStatesRequest): Promise<CoLoadingWarehouseStatesResponse> => {
    const { role } = getAuthData()!;
    const ids = [...new Set(shipmentIds)];
    if (!ids.length) return { shown: false, states: [], tolerancePct: 5 };
    try {
      const { states, switched, tolerancePct } = await warehouseConcept._internalWarehouseStates({ shipmentIds: ids });
      const shown = switched || seesConcepts(role);
      return { shown, states: shown ? states : [], tolerancePct };
    } catch (err) {
      log.warn(err, "co-loading: the warehouse's states could not be read");
      return { shown: false, states: [], tolerancePct: 5 };
    }
  },
);
