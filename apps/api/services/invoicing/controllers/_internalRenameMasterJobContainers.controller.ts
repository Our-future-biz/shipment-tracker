import { api } from "encore.dev/api";
import { masterJobCostService } from "../services/masterJobCost.service";

interface RenameMasterJobContainersRequest {
  companyId: string;
  masterJobId: string;
  /** Names this one correction: sent again with the same id, it changes nothing. */
  changeId: string;
  /** ISO time of the correction, which can arrive late: a container named on a line after it is another one. */
  correctedAt: string;
  /** All done at once, so two numbers can be swapped. */
  renames: { from: string; to: string }[];
}

// Internal only (Shipments' outbox): container numbers corrected on a master job are corrected on its cost lines too. The
// company comes from the calling service, and the history names the user the call is made as.
export const _internalRenameMasterJobContainers = api(
  { expose: false, auth: false, method: "POST", path: "/internal/invoicing/master-job-container-renames" },
  async ({ companyId, masterJobId, changeId, correctedAt, renames }: RenameMasterJobContainersRequest): Promise<void> =>
    masterJobCostService.renameContainers(companyId, masterJobId, changeId, correctedAt, renames),
);
