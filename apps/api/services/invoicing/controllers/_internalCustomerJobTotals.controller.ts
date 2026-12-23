import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { jobCostTotalsService } from "../services/jobCostTotals.service";
import type { CustomerJobInput, ShipmentCostTotals } from "../interfaces/interfaces";

interface CustomerJobTotalsRequest {
  jobs: CustomerJobInput[] & MaxLen<2000>;
}

interface CustomerJobTotalsResponse {
  items: ShipmentCostTotals[];
}

/**
 * Internal API of the customers service: revenue, cost and profit of many customers' jobs as Costs Breakdown works
 * them out, each in its customer's currency, for the Customer Database list. Read only: it fixes no rate.
 */
export const _internalCustomerJobTotals = api(
  { expose: false, auth: true, method: "POST", path: "/internal/invoicing/customer-job-totals" },
  async ({ jobs }: CustomerJobTotalsRequest): Promise<CustomerJobTotalsResponse> => ({
    items: await jobCostTotalsService.forCustomerJobs(getAuthData()!.companyID, jobs),
  }),
);
