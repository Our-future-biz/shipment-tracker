import { api } from "encore.dev/api";
import type { MinLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { shipmentService } from "../services/shipment.service";
import { masterJobService } from "../services/masterJob.service";
import type { ShipmentItem } from "../interfaces/interfaces";

interface LinkMasterJobRequest {
  shipmentId: string;
  mczNumber: string & MinLen<1>;
  /** The person said to link it although it is cancelled; without it a cancelled one is refused. */
  cancelledConfirmed?: boolean;
  /** The person said to link it although it did not sail in the master job's container; without it a Short-shipped one is refused. */
  confirmShortShipped?: boolean;
}

interface LinkMasterJobResponse {
  shipment: ShipmentItem;
}

// A shipment joining a master job takes over its MBL details.
export const shipmentLinkMasterJob = api(
  { expose: true, auth: true, method: "POST", path: "/shipments/:shipmentId/master-job" },
  async (req: LinkMasterJobRequest): Promise<LinkMasterJobResponse> => {
    const auth = getAuthData()!;
    await masterJobService.attachShipment(req.shipmentId, auth.companyID, req.mczNumber, auth.userID, { editor: auth, cancelledConfirmed: req.cancelledConfirmed, confirmShortShipped: req.confirmShortShipped });
    return { shipment: await shipmentService.get(req.shipmentId, auth.companyID) };
  },
);

interface UnlinkMasterJobRequest {
  shipmentId: string;
  /** The master job the screen showed it on: on another one by now it is refused (aborted), and stays there. */
  masterJobId?: string;
}

interface UnlinkMasterJobResponse {
  shipment: ShipmentItem;
}

export const shipmentUnlinkMasterJob = api(
  { expose: true, auth: true, method: "DELETE", path: "/shipments/:shipmentId/master-job" },
  async (req: UnlinkMasterJobRequest): Promise<UnlinkMasterJobResponse> => {
    const auth = getAuthData()!;
    await shipmentService.requireDetailsEditor(req.shipmentId, auth);
    // As the one who takes it off: the line asking to process the master job's split again is theirs (Test Council S1-Q4).
    await masterJobService.detachShipment(req.shipmentId, auth.companyID, auth.userID, req.masterJobId);
    return { shipment: await shipmentService.get(req.shipmentId, auth.companyID) };
  },
);
