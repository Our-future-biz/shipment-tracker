import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { countedTwiceService } from "../services/countedTwice.service";
import { masterJobCostService } from "../services/masterJobCost.service";
import { moneyOfMasterJobs } from "../services/masterJobCostStates.service";
import { masterJobInvoiceService } from "../services/masterJobInvoice.service";
import { masterJobResultService } from "../services/masterJobResult.service";
import type {
  CountedTwiceItem,
  MasterJobCostAdd,
  MasterJobCostState,
  MasterJobCostsView,
  MasterJobCostUpdate,
  MasterJobCostWas,
  MasterJobEstimate,
  MasterJobInvoiceInput,
  MasterJobInvoiceResult,
  MasterJobResult,
  MasterJobSplitStanding,
} from "../interfaces/interfaces";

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

interface MasterJobCostStatesRequest {
  /** The master jobs of the list */
  masterJobIds: string[] & MaxLen<500>;
}

interface MasterJobCostStatesResponse {
  /** The live master jobs among the ids */
  states: MasterJobCostState[];
}

/** How far the costs of the listed master jobs are: invoices missing, the split, and how many shipments are billed. No amounts. */
export const invoicingMasterJobCostStates = api(
  { expose: true, auth: true, method: "POST", path: "/invoicing/master-job-cost-states" },
  async ({ masterJobIds }: MasterJobCostStatesRequest): Promise<MasterJobCostStatesResponse> => ({
    states: (await moneyOfMasterJobs(getAuthData()!.companyID, masterJobIds)).map((m) => m.state),
  }),
);

/** What the master job earned over all its shipments, for a manager. */
export const invoicingMasterJobResult = api(
  { expose: true, auth: true, method: "GET", path: "/invoicing/master-jobs/:masterJobId/result" },
  async ({ masterJobId }: GetMasterJobCostsRequest): Promise<MasterJobResult> => {
    const { companyID, userID, role } = getAuthData()!;
    return masterJobResultService.get({ companyID, userID, role }, masterJobId);
  },
);

interface CreateMasterJobCostRequest extends MasterJobCostAdd {
  masterJobId: string;
}

export const invoicingMasterJobCostAdd = api(
  { expose: true, auth: true, method: "POST", path: "/invoicing/master-jobs/:masterJobId/costs" },
  async ({ masterJobId, ...input }: CreateMasterJobCostRequest): Promise<MasterJobCostsView> =>
    masterJobCostService.add(getAuthData()!.companyID, masterJobId, input, getAuthData()!.userID),
);

interface CopyMasterJobCostsRequest {
  masterJobId: string;
  /** The master job whose estimated costs are copied. */
  fromMasterJobId: string;
}

/** Copies another master job's estimated costs onto one that has none yet; never a real cost or an invoice. */
export const invoicingMasterJobCostsCopy = api(
  { expose: true, auth: true, method: "POST", path: "/invoicing/master-jobs/:masterJobId/costs/copy" },
  async ({ masterJobId, fromMasterJobId }: CopyMasterJobCostsRequest): Promise<MasterJobCostsView> =>
    masterJobCostService.copyEstimates(getAuthData()!.companyID, masterJobId, fromMasterJobId),
);

interface AddMasterJobEstimatesRequest {
  masterJobId: string;
  lines: MasterJobEstimate[] & MaxLen<50>;
}

/** Adds estimated lines at once, all or none: the freight and surcharges of a tariff's offer. */
export const invoicingMasterJobEstimatesAdd = api(
  { expose: true, auth: true, method: "POST", path: "/invoicing/master-jobs/:masterJobId/costs/estimates" },
  async ({ masterJobId, lines }: AddMasterJobEstimatesRequest): Promise<MasterJobCostsView> => masterJobCostService.addEstimates(getAuthData()!.companyID, masterJobId, lines),
);

interface UpdateMasterJobCostRequest extends MasterJobCostUpdate {
  masterJobId: string;
  costId: string;
}

export const invoicingMasterJobCostUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/invoicing/master-jobs/:masterJobId/costs/:costId" },
  async ({ masterJobId, costId, ...input }: UpdateMasterJobCostRequest): Promise<MasterJobCostsView> => {
    const { companyID, userID, role } = getAuthData()!;
    return masterJobCostService.update(companyID, masterJobId, costId, input, userID, role);
  },
);

interface PostMasterJobInvoiceRequest extends MasterJobInvoiceInput {
  masterJobId: string;
}

/**
 * A supplier's invoice read for the whole master job: its real cost goes onto the master job's own line of the charge.
 * The shipments get their parts once the split is processed. With `dryRun` it only answers where it goes and the parts.
 */
export const invoicingMasterJobInvoicePost = api(
  { expose: true, auth: true, method: "POST", path: "/invoicing/master-jobs/:masterJobId/invoice" },
  async ({ masterJobId, ...input }: PostMasterJobInvoiceRequest): Promise<MasterJobInvoiceResult> => {
    const { companyID, userID, role } = getAuthData()!;
    return masterJobInvoiceService.post(companyID, masterJobId, input, userID, role);
  },
);

interface CountedTwiceResponse {
  items: CountedTwiceItem[];
}

/** The shipments that may carry a master job's cost twice, for a manager to go through by hand. It changes nothing. */
export const invoicingCostsCountedTwice = api(
  { expose: true, auth: true, method: "GET", path: "/invoicing/costs-counted-twice" },
  async (): Promise<CountedTwiceResponse> => {
    const { companyID, userID, role } = getAuthData()!;
    return { items: await countedTwiceService.list({ companyID, userID, role }) };
  },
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
  supplierCustomerId?: string;
  estQty?: string;
  estAmount?: string;
  estCurrency?: string;
  realQty?: string;
  realAmount?: string;
  realCurrency?: string;
  invoiceNumber?: string;
  splitMethod?: string;
  inSplit?: boolean;
  containerNumber?: string;
  chargeOn?: boolean;
  /** Their ids, separated by commas */
  excludedShipmentIds?: string;
}

export const invoicingMasterJobCostDelete = api(
  { expose: true, auth: true, method: "DELETE", path: "/invoicing/master-jobs/:masterJobId/costs/:costId" },
  async ({ masterJobId, costId, splitMethod, excludedShipmentIds, ...was }: DeleteMasterJobCostRequest): Promise<MasterJobCostsView> => {
    const { companyID, userID, role } = getAuthData()!;
    const shown = {
      ...was,
      ...(splitMethod === undefined ? {} : { splitMethod: splitMethod as MasterJobCostWas["splitMethod"] }),
      ...(excludedShipmentIds === undefined ? {} : { excludedShipmentIds: excludedShipmentIds.split(",").filter(Boolean) }),
    };
    return masterJobCostService.remove(companyID, masterJobId, costId, userID, shown, role);
  },
);
