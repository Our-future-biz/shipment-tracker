import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { masterJobCostService } from "../services/masterJobCost.service";

interface RenameMasterJobContainersRequest {
  masterJobId: string;
  /** Names this one correction: sent again with the same id, it changes nothing. */
  changeId: string;
  /** ISO time of the correction, which can arrive late: a container named on a line after it is another one. */
  correctedAt: string;
  /** All done at once, so two numbers can be swapped. */
  renames: { from: string; to: string }[];
}

// Internal only (Shipments' outbox): container numbers corrected on a master job are corrected on its cost lines too. The
// company is that of the user the call is made as, whom the history names.
export const _internalRenameMasterJobContainers = api(
  { expose: false, auth: true, method: "POST", path: "/internal/invoicing/master-job-container-renames" },
  async ({ masterJobId, changeId, correctedAt, renames }: RenameMasterJobContainersRequest): Promise<void> =>
    masterJobCostService.renameContainers(getAuthData()!.companyID, masterJobId, changeId, correctedAt, renames),
);
