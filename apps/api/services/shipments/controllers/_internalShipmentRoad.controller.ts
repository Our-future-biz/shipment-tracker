import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { roadJobService } from "../services/roadJob.service";
import type { RoadJobBasics, RoadJobInput } from "../interfaces/interfaces";

interface RoadJobCreateResponse {
  shipmentId: string;
  jobNumber: string;
  /** The users could not be read: the job names nobody in Handled By yet */
  handledByUnread: boolean;
}

/** Internal API of the trucking service: a Road / Domestic job for a consignment that has none. */
export const _internalShipmentCreateRoad = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/road" },
  async (req: RoadJobInput): Promise<RoadJobCreateResponse> => {
    const auth = getAuthData()!;
    return roadJobService.create(auth.companyID, req, auth.userID);
  },
);

interface RoadJobRetireRequest {
  shipmentId: string;
}

/**
 * Internal API of the trucking service: takes back a job it created for a consignment that could
 * then not be saved (roadJob.service retire).
 */
export const _internalShipmentRoadRetire = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/road/:shipmentId/retire" },
  async ({ shipmentId }: RoadJobRetireRequest): Promise<void> => {
    const auth = getAuthData()!;
    await roadJobService.retire(auth.companyID, shipmentId, auth.userID, auth.role);
  },
);

interface RoadJobHandledByRequest {
  shipmentId: string;
}

/**
 * Internal API of the trucking service: the user who booked a consignment on a job with nobody in
 * Handled By becomes its Handled By (roadJob.service nameHandledBy).
 */
export const _internalShipmentRoadHandledBy = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/road/:shipmentId/handled-by" },
  async ({ shipmentId }: RoadJobHandledByRequest): Promise<void> => {
    const auth = getAuthData()!;
    await roadJobService.nameHandledBy(auth.companyID, shipmentId, auth.userID);
  },
);

interface RoadJobBasicsRequest {
  ids: string[];
}

interface RoadJobBasicsResponse {
  /** The live jobs among the ids (deleted or unknown ones are left out). */
  shipments: RoadJobBasics[];
}

/**
 * Internal API of the trucking service: job number, customer and status of its jobs. Invoicing
 * asks it too, and the warehouse service for the jobs of the records its main search finds.
 */
export const _internalShipmentBasics = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/basics" },
  async ({ ids }: RoadJobBasicsRequest): Promise<RoadJobBasicsResponse> => {
    return { shipments: await roadJobService.basics(getAuthData()!.companyID, ids) };
  },
);

interface RoadJobBillingRequest {
  shipmentId: string;
}

interface RoadJobBillingResponse {
  /** The Shipment Status now */
  status: string;
  /** False when the job was already Billing / Billed or is cancelled */
  changed: boolean;
}

/**
 * Internal API of the trucking service: every consignment of the job has its POD - the job's
 * Shipment Status becomes "Billing" (unless it is already Billing or Billed). Audited as the user.
 */
export const _internalShipmentMarkBilling = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/:shipmentId/billing" },
  async ({ shipmentId }: RoadJobBillingRequest): Promise<RoadJobBillingResponse> => {
    const auth = getAuthData()!;
    return roadJobService.markBilling(auth.companyID, shipmentId, auth.userID);
  },
);
