import { api } from "encore.dev/api";
import type { MinLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { masterJobService } from "../services/masterJob.service";
import { shipmentService } from "../services/shipment.service";
import type { MasterJobContainerLine, MasterJobItem, MasterJobShipmentItem } from "../interfaces/interfaces";

interface MasterJobShipmentsResponse {
  masterJob: MasterJobItem;
  containers: MasterJobContainerLine[];
  shipments: MasterJobShipmentItem[];
}

interface MasterJobShipmentsLinkRequest {
  masterJobId: string;
  shipmentIds: string[] & MinLen<1>;
}

// Links shipments to the master job and copies its MBL details onto them.
export const masterJobShipmentsLink = api(
  { expose: true, auth: true, method: "POST", path: "/master-jobs/:masterJobId/shipments" },
  async (req: MasterJobShipmentsLinkRequest): Promise<MasterJobShipmentsResponse> => {
    const auth = getAuthData()!;
    // Checked for all of them first, so a refusal links none.
    for (const id of req.shipmentIds) await shipmentService.requireDetailsEditor(id, auth);
    return masterJobService.linkShipments(req.masterJobId, auth.companyID, req.shipmentIds, auth.userID);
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
