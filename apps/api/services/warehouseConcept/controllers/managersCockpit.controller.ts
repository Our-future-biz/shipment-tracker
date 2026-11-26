import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import type { WarehouseManagersCockpit } from "../interfaces/cockpit.interfaces";
import { managersCockpitService } from "../services/managersCockpit.service";
import { shipmentOutboxRepository } from "../repositories/shipmentOutbox.repository";
import { gateEventOutboxRepository } from "../repositories/gateEventOutbox.repository";
import { STALE_PENDING_MINUTES } from "../services/shipmentOutbox.service";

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
    const [shipments, trucking] = await Promise.all([
      shipmentOutboxRepository.unsentHealth(STALE_PENDING_MINUTES, companyID),
      gateEventOutboxRepository.unsentHealth(STALE_PENDING_MINUTES, companyID),
    ]);
    return { shipmentUpdatesFailed: shipments.failed, truckingFailed: trucking.failed };
  },
);
