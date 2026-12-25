import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { masterJobCostService } from "../services/masterJobCost.service";

interface MasterJobCostCountRequest {
  masterJobId: string;
}

interface MasterJobCostCountResponse {
  /** How many costs the master job has, a deleted one too */
  costs: number;
}

/**
 * Internal API of the shipments service: asked right after a master job was deleted, whether somebody
 * added a cost to it at that moment - it is then brought back. The costs' view answers only a live one.
 */
export const _internalMasterJobCostCount = api(
  { expose: false, auth: true, method: "GET", path: "/internal/invoicing/master-jobs/:masterJobId/cost-count" },
  async ({ masterJobId }: MasterJobCostCountRequest): Promise<MasterJobCostCountResponse> => ({
    costs: await masterJobCostService.costCount(getAuthData()!.companyID, masterJobId),
  }),
);
