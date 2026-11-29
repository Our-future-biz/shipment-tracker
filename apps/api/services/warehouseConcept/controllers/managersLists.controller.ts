import { api, Query } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import type { GateOutOverrideRow } from "../services/containerSeam";
import type { MissingAfterCount } from "../services/stockCount";
import { managersListsService } from "../services/managersLists.service";

interface MissingAfterCountResponse {
  rows: MissingAfterCount[];
}

// "Missing after count" on Warehouse Concept → Managers (Test Council S5-Q5, answer (c)): the stock
// lines a finished count did not find that are still on hand and that no later count found - to find,
// or to confirm gone. READ ONLY: nothing is held. Managers only.
export const warehouseMissingAfterCount = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse-concept/managers/missing-after-count" },
  async (): Promise<MissingAfterCountResponse> => {
    const { companyID } = requireRole("superadmin", "admin", "manager");
    return { rows: await managersListsService.missingAfterCount(companyID) };
  },
);

interface GateOutOverridesResponse {
  /** YYYY-MM */
  month: string;
  rows: GateOutOverrideRow[];
}

// The month's list of export boxes a manager let out with something missing - the VGM not sent, no
// export MRN, not cleared, a house off the box's sailing (Test Council S5-14): as the month's waiver
// list, with what was missing, the reason and who. Managers only.
export const warehouseGateOutOverrides = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse-concept/managers/gate-out-overrides" },
  async ({ month }: { month?: Query<string> }): Promise<GateOutOverridesResponse> => {
    const { companyID } = requireRole("superadmin", "admin", "manager");
    return managersListsService.gateOutOverrides(companyID, month);
  },
);
