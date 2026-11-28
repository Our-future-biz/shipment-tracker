import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { coLoadingMoneyService } from "../services/coLoadingMoney.service";
import type { CoLoadingMasterJobAsked, CoLoadingMasterJobLines, CoLoadingMoneyItem, CoLoadingMoneyJob } from "../interfaces/interfaces";

interface CoLoadingMoneyRequest {
  /** The sailing's shipments with their dates, which choose the ČNB rates each is valued at, and its service's direction, which sorts their box lines (Review money minor 15). */
  jobs: CoLoadingMoneyJob[] & MaxLen<500>;
}

/**
 * Internal API of the shipments service (Co-Loading Concept → a sailing's Earnings): each shipment's
 * selling, inland delivery and other costs from its Costs Breakdown, and its own freight and
 * master-job lines apart - one call for the whole sailing. Read only: it fixes no rate. Company
 * from the caller's auth.
 */
export const _internalCoLoadingMoney = api(
  { expose: false, auth: true, method: "POST", path: "/internal/invoicing/co-loading-money" },
  async ({ jobs }: CoLoadingMoneyRequest): Promise<{ items: CoLoadingMoneyItem[] }> => ({
    items: await coLoadingMoneyService.forJobs(getAuthData()!.companyID, jobs),
  }),
);

interface CoLoadingMasterJobLinesRequest {
  /** The sailings' Master Jobs, each with its service's direction and mode. */
  masterJobs: CoLoadingMasterJobAsked[] & MaxLen<500>;
}

/**
 * Internal API of the shipments service (Co-Loading Concept → a sailing's Earnings and the month-end
 * accrual list, Test Council S2-01): what each sailing's Master Job carries for its box - its own cost
 * lines, by the box cost they stand for and whether their supplier invoice is in. Read only. Company
 * from the caller's auth: another company's Master Job has no lines.
 */
export const _internalCoLoadingMasterJobLines = api(
  { expose: false, auth: true, method: "POST", path: "/internal/invoicing/co-loading-master-job-lines" },
  async ({ masterJobs }: CoLoadingMasterJobLinesRequest): Promise<{ masterJobs: CoLoadingMasterJobLines[] }> => ({
    masterJobs: await coLoadingMoneyService.masterJobLines(getAuthData()!.companyID, masterJobs),
  }),
);
