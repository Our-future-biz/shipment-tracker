import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { jobConsignmentsService, type LiveJobConsignment } from "../services/jobConsignments.service";

interface JobConsignmentsRequest {
  shipmentId: string;
}

interface JobConsignmentsResponse {
  /** The job's consignments not cancelled and not Ready to bill (each says whether it is delivered); none while the company does not work in Trucking (Off, or before its cut-over day). */
  consignments: LiveJobConsignment[];
}

// Shipments only (expose: false), before it cancels a job or changes its customer. The caller's
// company scopes it; an id that names no job of the company has none.
export const _internalTruckingJobConsignments = api(
  { expose: false, auth: true, method: "POST", path: "/internal/trucking/job-consignments" },
  async ({ shipmentId }: JobConsignmentsRequest): Promise<JobConsignmentsResponse> => {
    return { consignments: await jobConsignmentsService.liveOf(getAuthData()!.companyID, shipmentId) };
  },
);
