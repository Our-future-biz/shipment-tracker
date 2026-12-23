import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { shipmentService } from "../services/shipment.service";
import type { CustomerJob } from "../interfaces/interfaces";

interface CustomerJobsResponse {
  jobs: CustomerJob[];
}

/**
 * Internal API of the customers service: every live job of the caller's company linked to a customer, not Cancelled,
 * with the dates that choose its ČNB rates, for the money columns of the Customer Database list.
 */
export const _internalCustomerJobs = api(
  { expose: false, auth: true, method: "GET", path: "/internal/shipments/customer-jobs" },
  async (): Promise<CustomerJobsResponse> => ({ jobs: await shipmentService.customerJobs(getAuthData()!.companyID) }),
);
