import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import type { TruckingManagersBadges } from "../interfaces/managers.interfaces";
import { requireManager } from "../lib/roles";
import { truckingManagersBadgesService } from "../services/managersBadges.service";

// Trucking → Managers: the URGENT figures beside the Money and the Hauliers and prices tabs' names, which every tab shows,
// without the two whole tabs. Read only; for superadmins, admins and managers.
export const truckingManagersBadges = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/managers-badges" },
  async (): Promise<{ badges: TruckingManagersBadges }> => {
    const actor = requireRole();
    requireManager(actor.role, "open Trucking → Managers");
    return { badges: await truckingManagersBadgesService.badges(actor) };
  },
);
