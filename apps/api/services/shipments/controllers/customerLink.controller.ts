import { APIError, ErrCode, api } from "encore.dev/api";
import { writeFileResponse, writeNotFound, writeTooManyRequests } from "../../../lib/fileContent";
import { getAuthData } from "~encore/auth";
import type { PublicShipmentStatus, ShipmentCustomerLink } from "../interfaces/interfaces";
import { customerLinkService } from "../services/customerLink.service";
import type { TrackingActor } from "../services/tracking.service";

const actor = (): TrackingActor => {
  const { userID, companyID, role } = getAuthData()!;
  return { userID, companyID, role };
};

// The shipment's link, as the desk sees it.
export const customerLinkGet = api(
  { expose: true, auth: true, method: "GET", path: "/shipments/:shipmentId/customer-link" },
  async ({ shipmentId }: { shipmentId: string }): Promise<{ link: ShipmentCustomerLink | null }> => {
    return { link: await customerLinkService.get(shipmentId, actor().companyID) };
  },
);

// A new link, in place of any earlier one. The answer is the only time the URL is known.
export const customerLinkCreate = api(
  { expose: true, auth: true, method: "POST", path: "/shipments/:shipmentId/customer-link" },
  async ({ shipmentId }: { shipmentId: string }): Promise<{ url: string; link: ShipmentCustomerLink }> => {
    return customerLinkService.create(shipmentId, actor());
  },
);

export const customerLinkRevoke = api(
  { expose: true, auth: true, method: "DELETE", path: "/shipments/:shipmentId/customer-link" },
  async ({ shipmentId }: { shipmentId: string }): Promise<void> => {
    await customerLinkService.revoke(shipmentId, actor());
  },
);

// The customer's page, without a login: the link's token is the only key. Every invalid, revoked or
// expired link answers the same 404. A link asked too often answers 429 (lib/customerLink linkAskAllowed), its PODs too.
export const publicShipmentStatus = api(
  { expose: true, auth: false, method: "GET", path: "/public/shipment-status/:token", sensitive: true },
  async ({ token }: { token: string }): Promise<{ status: PublicShipmentStatus }> => {
    return { status: await customerLinkService.publicStatus(token) };
  },
);

// A POD from the customer's page (Owl Council 3, S5), without a login: the link's token is the key, and only a
// POD the page offers now is handed out. Always a download. Every other ask answers the same 404.
// Path: /public/shipment-status/:token/pods/:podId
export const publicShipmentPod = api.raw(
  { expose: true, auth: false, method: "GET", path: "/public/shipment-status/:token/pods/:podId", sensitive: true },
  async (req, resp) => {
    const parts = new URL(req.url ?? "", "http://localhost").pathname.split("/").filter(Boolean); // [public, shipment-status, token, pods, id]
    try {
      const file = await customerLinkService.podContent(parts[2] ?? "", parts[4] ?? "");
      if (file) writeFileResponse(resp, file, true);
      else writeNotFound(resp);
    } catch (err) {
      if (!(err instanceof APIError) || err.code !== ErrCode.ResourceExhausted) throw err;
      writeTooManyRequests(resp, err.message);
    }
  },
);
