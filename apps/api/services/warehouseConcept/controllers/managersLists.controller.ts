import { api, Query } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { containerRepository } from "../repositories/warehouseRecords.repository";
import { stockCountRepository } from "../repositories/stockCount.repository";
import { stockLineRepository } from "../repositories/warehouseStock.repository";
import { gateOutOverridesOf, type GateOutOverrideRow } from "../services/containerSeam";
import { missingAfterCounts, type MissingAfterCount } from "../services/stockCount";
import { pragueDate } from "../services/storage";

/** How many of the newest counts the "missing after count" list reads. */
const COUNTS_READ = 60;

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
    const [counts, open] = await Promise.all([stockCountRepository.recent(companyID, COUNTS_READ), stockLineRepository.listOpen(companyID)]);
    return {
      rows: missingAfterCounts(
        counts,
        open.map((l) => ({ id: l.id, movementId: l.movementId, job: l.job, customer: l.customer, pieces: l.pieces, location: l.location, status: l.status, closedAt: l.closedAt })),
      ),
    };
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
    const wanted = /^\d{4}-\d{2}$/.test(month ?? "") ? (month as string) : pragueDate(new Date()).slice(0, 7);
    const containers = await containerRepository.listForCompany(companyID, 5000);
    return { month: wanted, rows: gateOutOverridesOf(containers, wanted, pragueDate) };
  },
);
