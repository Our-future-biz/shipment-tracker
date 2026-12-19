import { APIError, api, type Query } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import type { TruckingManagersHauliers } from "../interfaces/managers.interfaces";
import { HAULIER_SIGNALS } from "../lib/managersHauliers";
import { requireManager } from "../lib/roles";
import { truckingManagersHauliersService } from "../services/managersHauliers.service";

interface TruckingManagersHauliersRequest {
  /** A signal tile: the two cards hold only its rows. The tiles are counted as without it. */
  signal?: Query<string>;
}

// Trucking → Managers, the Hauliers and prices tab (Council Outlay 16, step 6): the hauliers blocked with work open,
// papers, sanctions, VAT and scorecard, the buy lists ending, the fuel index, the lanes no haulier prices, and the
// changed bank accounts. Read only; for superadmins, admins and managers.
export const truckingManagersHauliers = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/managers-hauliers" },
  async ({ signal }: TruckingManagersHauliersRequest): Promise<{ hauliers: TruckingManagersHauliers }> => {
    const actor = requireRole();
    requireManager(actor.role, "open Trucking → Managers");
    const only = HAULIER_SIGNALS.find((s) => s === signal) ?? null;
    // An unknown one is refused, never read as "all".
    if (signal !== undefined && !only) throw APIError.invalidArgument(`signal must be one of ${HAULIER_SIGNALS.join(", ")}`);
    return { hauliers: await truckingManagersHauliersService.hauliers(actor, only) };
  },
);
