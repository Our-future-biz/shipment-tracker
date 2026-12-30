import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { masterJobCostService } from "../services/masterJobCost.service";
import type { MasterJobCostAdd, MasterJobCostsView, MasterJobCostUpdate, MasterJobCostWas, MasterJobSplitStanding } from "../interfaces/interfaces";

// A master job's Costs Breakdown: buying lines shared out over its shipments. Every write answers
// with the whole view: the split as it now stands, and whether the shipments carry it yet.

interface GetMasterJobCostsRequest {
  masterJobId: string;
}

export const invoicingMasterJobCosts = api(
  { expose: true, auth: true, method: "GET", path: "/invoicing/master-jobs/:masterJobId/costs" },
  async ({ masterJobId }: GetMasterJobCostsRequest): Promise<MasterJobCostsView> => masterJobCostService.view(getAuthData()!.companyID, masterJobId),
);

interface MasterJobSplitStandingResponse {
  standing: MasterJobSplitStanding;
}

/** Whether the master job's shipments carry its costs yet: asked before one of them is billed. */
export const invoicingMasterJobSplitStanding = api(
  { expose: true, auth: true, method: "GET", path: "/invoicing/master-jobs/:masterJobId/split-standing" },
  async ({ masterJobId }: GetMasterJobCostsRequest): Promise<MasterJobSplitStandingResponse> => masterJobCostService.splitStanding(getAuthData()!.companyID, masterJobId),
);

interface CreateMasterJobCostRequest extends MasterJobCostAdd {
  masterJobId: string;
}

export const invoicingMasterJobCostAdd = api(
  { expose: true, auth: true, method: "POST", path: "/invoicing/master-jobs/:masterJobId/costs" },
  async ({ masterJobId, ...input }: CreateMasterJobCostRequest): Promise<MasterJobCostsView> =>
    masterJobCostService.add(getAuthData()!.companyID, masterJobId, input, getAuthData()!.userID),
);

interface UpdateMasterJobCostRequest extends MasterJobCostUpdate {
  masterJobId: string;
  costId: string;
}

export const invoicingMasterJobCostUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/invoicing/master-jobs/:masterJobId/costs/:costId" },
  async ({ masterJobId, costId, ...input }: UpdateMasterJobCostRequest): Promise<MasterJobCostsView> =>
    masterJobCostService.update(getAuthData()!.companyID, masterJobId, costId, input, getAuthData()!.userID),
);

/** Puts the split into the shipments' Costs Breakdowns: nothing else does. */
export const invoicingMasterJobProcessSplit = api(
  { expose: true, auth: true, method: "POST", path: "/invoicing/master-jobs/:masterJobId/process-split" },
  async ({ masterJobId }: GetMasterJobCostsRequest): Promise<MasterJobCostsView> => masterJobCostService.process(getAuthData()!.companyID, masterJobId),
);

/**
 * What the screen showed of the line ("" for none), beside its id: somebody else having changed one of these since, the
 * line is not deleted (code aborted). Left out: not checked. Flat, as a DELETE is sent in the address.
 */
interface DeleteMasterJobCostRequest {
  masterJobId: string;
  costId: string;
  category?: string;
  description?: string;
  vendor?: string;
  estQty?: string;
  estAmount?: string;
  estCurrency?: string;
  realQty?: string;
  realAmount?: string;
  realCurrency?: string;
  invoiceNumber?: string;
  splitMethod?: string;
  inSplit?: boolean;
  /** Their ids, separated by commas */
  excludedShipmentIds?: string;
}

export const invoicingMasterJobCostDelete = api(
  { expose: true, auth: true, method: "DELETE", path: "/invoicing/master-jobs/:masterJobId/costs/:costId" },
  async ({ masterJobId, costId, splitMethod, excludedShipmentIds, ...was }: DeleteMasterJobCostRequest): Promise<MasterJobCostsView> =>
    masterJobCostService.remove(getAuthData()!.companyID, masterJobId, costId, getAuthData()!.userID, {
      ...was,
      ...(splitMethod === undefined ? {} : { splitMethod: splitMethod as MasterJobCostWas["splitMethod"] }),
      ...(excludedShipmentIds === undefined ? {} : { excludedShipmentIds: excludedShipmentIds.split(",").filter(Boolean) }),
    }),
);
