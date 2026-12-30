import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { masterJobService } from "../services/masterJob.service";
import type { MasterJobForCosts } from "../interfaces/interfaces";

interface MasterJobsForCostsRequest {
  masterJobIds: string[] & MaxLen<500>;
}

interface MasterJobsForCostsResponse {
  /** The live master jobs among the ids (deleted or unknown ones are left out). */
  masterJobs: MasterJobForCosts[];
}

/** Internal API of the invoicing service: many master jobs with their days and shipments, for the state of their costs and what no shipment carries. */
export const _internalMasterJobsForCosts = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/master-jobs/for-costs" },
  async ({ masterJobIds }: MasterJobsForCostsRequest): Promise<MasterJobsForCostsResponse> => ({ masterJobs: await masterJobService.forCosts(masterJobIds, getAuthData()!.companyID) }),
);
