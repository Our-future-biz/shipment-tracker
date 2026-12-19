import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import type { TruckingManagersTeam } from "../interfaces/managers.interfaces";
import { requireManager } from "../lib/roles";
import { truckingManagersTeamService } from "../services/managersTeam.service";

// Trucking → Managers, the Team tab (Council Outlay 16, step 8): who answers for how many consignments in work, by the
// Handled By of their road jobs. Read only; for superadmins, admins and managers.
export const truckingManagersTeam = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/managers-team" },
  async (): Promise<{ team: TruckingManagersTeam }> => {
    const actor = requireRole();
    requireManager(actor.role, "open Trucking → Managers");
    return { team: await truckingManagersTeamService.team(actor) };
  },
);
