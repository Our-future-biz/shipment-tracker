import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { shipmentService } from "../services/shipment.service";
import type { JobDates } from "../interfaces/interfaces";

interface JobDatesRequest {
  ids: string[] & MaxLen<200>;
}

interface JobDatesResponse {
  /** One per id that is a live shipment of the caller's company; the others are left out */
  jobs: JobDates[];
}

/**
 * Internal API of the invoicing service: the dates that choose the jobs' ČNB rates and whose they are, for the money
 * columns of the Shipments list.
 */
export const _internalJobDates = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/job-dates" },
  async ({ ids }: JobDatesRequest): Promise<JobDatesResponse> => ({ jobs: await shipmentService.jobDates(getAuthData()!.companyID, ids) }),
);
