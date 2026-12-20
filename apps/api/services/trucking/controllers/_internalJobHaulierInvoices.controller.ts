import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { JobHaulierInvoices } from "../interfaces/haulierInvoice.interfaces";
import { truckingManagersMoneyService } from "../services/managersMoney.service";

interface JobHaulierInvoicesRequest {
  /** The jobs (Shipments ids); ids that are not uuids are left out */
  shipmentIds: string[] & MaxLen<2000>;
}

interface JobHaulierInvoicesResponse {
  jobs: JobHaulierInvoices[];
  /**
   * False: the company's holidays could not be read, so toApprove and toApproveUrgent were worked out on weekends and
   * public holidays only - the caller names that as not known
   */
  holidaysRead: boolean;
}

/**
 * Internal API of the shipments service (Shipments → Managers → Money; Council Outlay 16, D19): per job, its haulier
 * invoices overdue, blocked and waiting for approval, as Trucking → Managers → Money judges them. A job with none is
 * left out. Read only; company from the caller's auth.
 */
export const _internalTruckingJobHaulierInvoices = api(
  { expose: false, auth: true, method: "POST", path: "/internal/trucking/job-haulier-invoices" },
  async ({ shipmentIds }: JobHaulierInvoicesRequest): Promise<JobHaulierInvoicesResponse> => {
    const auth = getAuthData()!;
    return truckingManagersMoneyService.forJobs(auth.companyID, auth.userID, shipmentIds);
  },
);
