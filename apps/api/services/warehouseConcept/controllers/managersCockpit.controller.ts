import { api, Query } from "encore.dev/api";
import type { WaiverRow } from "../services/lineSettlement";
import { requireRole } from "../../../lib/rbac";
import type { WarehouseManagersCockpit } from "../interfaces/cockpit.interfaces";
import { managersCockpitService } from "../services/managersCockpit.service";
import { managersListsService } from "../services/managersLists.service";

// The managers' cockpit (Warehouse Concept → Managers): what is urgent in the warehouse or may
// turn into an issue, counted over every record of the company. Managers only (the same roles as
// the supervisor override); the page polls it every minute.
export const warehouseManagersCockpit = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse-concept/managers/cockpit" },
  async (): Promise<{ cockpit: WarehouseManagersCockpit }> => {
    const { companyID } = requireRole("superadmin", "admin", "manager");
    return { cockpit: await managersCockpitService.cockpit(companyID) };
  },
);

interface WarehouseWaiversResponse {
  /** YYYY-MM */
  month: string;
  rows: WaiverRow[];
  /** The total of the waivers still standing (one taken back is listed, not counted: Test Council S4-04). */
  totalCzk: number;
  /** How many of the rows still stand. */
  standing: number;
}

// The month's waiver list (Owl Council 2, F6): every "Storage settled" or "Charges" line a manager
// waived, with the amount, the reason and who. Managers only.
export const warehouseWaivers = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse-concept/managers/waivers" },
  async ({ month }: { month?: Query<string> }): Promise<WarehouseWaiversResponse> => {
    const { companyID } = requireRole("superadmin", "admin", "manager");
    return managersListsService.waivers(companyID, month);
  },
);

interface WarehouseHandoversForMe {
  /** Updates the gate owes shipments (received / released days, plates, exceptions told) that failed for good. */
  shipmentUpdatesFailed: number;
  /** Gate events for Trucking that failed for good. */
  truckingFailed: number;
}

// The bell's line for warehouse managers (Owl Council 2, T10: a hand-over that failed for good had
// no owner - it went to the log, and to the cockpit only for who opened it). How many wait for a
// manager to send them again; the bell polls it. Managers only.
export const warehouseHandoversForMe = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse-concept/managers/handovers" },
  async (): Promise<WarehouseHandoversForMe> => {
    const { companyID } = requireRole("superadmin", "admin", "manager");
    return managersListsService.handoversForMe(companyID);
  },
);
