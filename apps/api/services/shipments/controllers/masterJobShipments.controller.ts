import { api } from "encore.dev/api";
import type { MaxLen, MinLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { masterJobService, type MasterJobSeen } from "../services/masterJob.service";
import { shipmentService } from "../services/shipment.service";
import type { MasterJobContainerLine, MasterJobItem, MasterJobShipmentItem } from "../interfaces/interfaces";

interface MasterJobShipmentsResponse {
  masterJob: MasterJobItem;
  containers: MasterJobContainerLine[];
  shipments: MasterJobShipmentItem[];
}

interface MasterJobShipmentsLinkRequest {
  masterJobId: string;
  shipmentIds: string[] & MinLen<1> & MaxLen<500>;
  /** The person said to link the cancelled ones too; without it they are refused, nothing linked. */
  cancelledConfirmed?: boolean;
  /** The person said to link those that did not sail in its container too; without it Short-shipped ones are refused (reason "short_shipped"). */
  confirmShortShipped?: boolean;
  /** The master job each was on, null for none, as the screen showed it: one on another by now refuses all (reason "moved"). */
  expected?: MasterJobSeen[] & MaxLen<500>;
}

// Links shipments to the master job and copies its MBL details onto them: all of them or none. A refusal names the
// ones in the way in its details, { notLinked: { reason, shipments } }.
export const masterJobShipmentsLink = api(
  { expose: true, auth: true, method: "POST", path: "/master-jobs/:masterJobId/shipments" },
  async (req: MasterJobShipmentsLinkRequest): Promise<MasterJobShipmentsResponse> => {
    const auth = getAuthData()!;
    return masterJobService.linkShipments(req.masterJobId, auth.companyID, req.shipmentIds, auth.userID, {
      editor: auth,
      cancelledConfirmed: req.cancelledConfirmed,
      confirmShortShipped: req.confirmShortShipped,
      expected: req.expected,
    });
  },
);

interface MasterJobShipmentUnlinkRequest {
  masterJobId: string;
  shipmentId: string;
}

// Takes a shipment off the master job; the shipment keeps the values it got.
export const masterJobShipmentUnlink = api(
  { expose: true, auth: true, method: "DELETE", path: "/master-jobs/:masterJobId/shipments/:shipmentId" },
  async (req: MasterJobShipmentUnlinkRequest): Promise<MasterJobShipmentsResponse> => {
    const auth = getAuthData()!;
    await shipmentService.requireDetailsEditor(req.shipmentId, auth);
    // As the one who takes it off: the line asking to process the master job's split again is theirs (Test Council S1-Q4).
    return masterJobService.unlinkShipment(req.masterJobId, auth.companyID, req.shipmentId, auth.userID);
  },
);
