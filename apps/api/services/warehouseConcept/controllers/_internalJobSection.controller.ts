import { api } from "encore.dev/api";
import { warehouseService } from "../services/warehouse.service";

interface JobSectionRequest {
  /** The company, as Shipments asks on behalf of the signed-in person and passes the company on. */
  companyId: string;
  shipmentId: string;
}

interface JobSectionResponse {
  /** The job section's remeasured lines as saved ("" when none): the JSON Cargo Details accepts. */
  remeasureRows: string;
  /** When Operations were informed ("" when never). */
  informOperationsSent: string;
}

// Internal only (Shipments, accepting the warehouse's remeasurement): the job section's remeasured
// lines, read from the shipment's position, else its own row. READ ONLY.
export const _internalJobSection = api(
  { expose: false, auth: false, method: "POST", path: "/internal/warehouse-concept/job-section" },
  async ({ companyId, shipmentId }: JobSectionRequest): Promise<JobSectionResponse> => warehouseService.jobSectionFor(companyId, shipmentId),
);
