import { APIError, api, type Query } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import type { TruckingManagersMoney } from "../interfaces/managers.interfaces";
import { MONEY_SIGNALS } from "../lib/managersMoney";
import { requireManager } from "../lib/roles";
import { truckingManagersMoneyService } from "../services/managersMoney.service";

interface TruckingManagersMoneyRequest {
  /** A signal tile: the two cards hold only its rows. The tiles are counted as without it. */
  signal?: Query<string>;
}

// Trucking → Managers, the Money tab (Council Outlay 16, step 5): haulier invoices, credit owed back, exception money,
// price changes, internal months and the month end. Read only; for superadmins, admins and managers.
export const truckingManagersMoney = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/managers-money" },
  async ({ signal }: TruckingManagersMoneyRequest): Promise<{ money: TruckingManagersMoney }> => {
    const actor = requireRole();
    requireManager(actor.role, "open Trucking → Managers");
    const only = MONEY_SIGNALS.find((s) => s === signal) ?? null;
    // An unknown one is refused, never read as "all".
    if (signal !== undefined && !only) throw APIError.invalidArgument(`signal must be one of ${MONEY_SIGNALS.join(", ")}`);
    return { money: await truckingManagersMoneyService.money(actor, only) };
  },
);
