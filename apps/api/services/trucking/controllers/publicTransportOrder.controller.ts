import { api } from "encore.dev/api";
import { publicOrderService } from "../services/publicOrder.service";
import type { FileDownload, PublicTransportOrder } from "../interfaces/interfaces";

// The haulier's page, without a login: the link's token is the only key. Every invalid, expired
// or revoked link answers the same 404 "This link is no longer valid".

interface PublicTransportOrderRequest {
  token: string;
}

interface PublicTransportOrderResponse {
  order: PublicTransportOrder;
}

export const publicTransportOrderGet = api(
  { expose: true, auth: false, method: "GET", path: "/public/transport-orders/:token", sensitive: true },
  async ({ token }: PublicTransportOrderRequest): Promise<PublicTransportOrderResponse> => {
    return { order: await publicOrderService.get(token) };
  },
);

interface PublicTransportOrderRespondRequest {
  token: string;
  action: "CONFIRM" | "REJECT";
  /** Who answers */
  name: string;
  /** Required to reject */
  reason: string;
  /** To confirm (Owl Council 3, D27): the truck's plate, the trailer's (when there is one), the driver's name and phone */
  tractorPlate?: string;
  trailerPlate?: string;
  driverName?: string;
  driverPhone?: string;
  /** To confirm, once we have our own carrier conditions: they are accepted */
  acceptConditions?: boolean;
  /** The conditions' version the page showed: a Confirm of an older one is refused (Test Council S10-04) */
  conditionsVersion?: number;
  /** The order's `sentAt` the page showed: a Confirm from a page opened before a re-send is refused (S8-11) */
  orderSentAt?: string;
  /** "Not known yet": confirmed without the truck or the driver, which are chased before the pick-up (S10-Q3) */
  vehicleLater?: boolean;
}

interface PublicTransportOrderPdfRequest {
  token: string;
}

interface PublicTransportOrderPdfResponse {
  file: FileDownload;
}

// The order's PDF as the haulier keeps it: without the pick-up PIN and the link (Owl Council 3, D27).
export const publicTransportOrderPdf = api(
  { expose: true, auth: false, method: "GET", path: "/public/transport-orders/:token/pdf", sensitive: true },
  async ({ token }: PublicTransportOrderPdfRequest): Promise<PublicTransportOrderPdfResponse> => {
    return { file: await publicOrderService.pdf(token) };
  },
);

// Confirm or reject the order, once.
export const publicTransportOrderRespond = api(
  { expose: true, auth: false, method: "POST", path: "/public/transport-orders/:token/respond", sensitive: true },
  async ({ token, ...input }: PublicTransportOrderRespondRequest): Promise<PublicTransportOrderResponse> => {
    return { order: await publicOrderService.respond(token, input) };
  },
);

interface PublicTransportOrderPodRequest {
  token: string;
  fileName: string;
  /** A photo or a PDF, at most 10 MB */
  fileBase64: string;
  /** When it was delivered: required unless the delivery is stamped already (null = not given); never in the future, and as far back as the pick-up - its stamp, or without one the planned pick-up day or the order's send, whichever is earlier (Test Council S6-03, S6-05) - and never before the booking (Council Outlay 16, D32) */
  deliveredAt: string | null;
  receiverName: string;
  /** The haulier's word on the POD: CLEAN (no remarks on the CMR / delivery note) or REMARKS (Owl Council 3, R9 · C2) */
  condition?: string;
  /** With remarks: what they say (3 to 1,000 characters) */
  remarks?: string;
}

// Uploads the POD: stamps delivered (when missing) and POD received; our team then checks it.
export const publicTransportOrderPod = api(
  { expose: true, auth: false, method: "POST", path: "/public/transport-orders/:token/pod", bodyLimit: 15 * 1024 * 1024, sensitive: true },
  async ({ token, ...input }: PublicTransportOrderPodRequest): Promise<PublicTransportOrderResponse> => {
    return { order: await publicOrderService.pod(token, { ...input, deliveredAt: input.deliveredAt ?? null }) };
  },
);
