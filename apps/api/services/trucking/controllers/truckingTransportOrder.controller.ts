import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { transportOrderService } from "../services/transportOrder.service";
import type { DocLanguageCode, FileDownload, TripDetail } from "../interfaces/interfaces";

interface TruckingFileResponse {
  file: FileDownload;
}

interface TruckingTransportOrderPdfRequest {
  id: string;
  /** Typed by the user (shown once in Shipments): printed on the PDF only, never stored or logged */
  pickupPin: string | null;
  language: DocLanguageCode;
}

interface TruckingOrderCopyRequest {
  id: string;
  copyId: string;
}

// A copy of a transport order as it was sent (Owl Council 3, T8): without the PIN and the link.
export const truckingTransportOrderCopy = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/trips/:id/order-copies/:copyId" },
  async ({ id, copyId }: TruckingOrderCopyRequest): Promise<TruckingFileResponse> => {
    return { file: await transportOrderService.orderCopy(requireRole(), id, copyId) };
  },
);

// The transport order PDF. Refused while the margin is below the floor without approval, or the haulier is blocked.
export const truckingTransportOrderPdf = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/trips/:id/transport-order/pdf", sensitive: true },
  async ({ id, pickupPin, language }: TruckingTransportOrderPdfRequest): Promise<TruckingFileResponse> => {
    return { file: await transportOrderService.pdf(requireRole(), id, { pickupPin, language }) };
  },
);

interface TruckingTransportOrderSendRequest {
  id: string;
  pickupPin: string | null;
  language: DocLanguageCode;
  to: string[];
  note: string;
  /** The link sent before went to the wrong person: stop every earlier link of the trip (Test Council S9-Q4) */
  stopEarlierLinks?: boolean;
}

interface TruckingTransportOrderSendResponse {
  trip: TripDetail;
  /** E-mail is off: recorded as sent, the PDF comes back for the user to send */
  recordedOnly: boolean;
  file: FileDownload;
  /**
   * The haulier's new link to confirm the order and upload the POD, as printed on the PDF. Given
   * only in this answer (the server keeps only its hash) and never logged; null for an LTL trip,
   * which has no link.
   */
  haulierLink: string | null;
}

// Sends (or, while e-mail is off, records as sent) the transport order with a new haulier link.
export const truckingTransportOrderSend = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/trips/:id/transport-order/send", sensitive: true },
  async ({ id, ...input }: TruckingTransportOrderSendRequest): Promise<TruckingTransportOrderSendResponse> => {
    return transportOrderService.send(requireRole(), id, input);
  },
);

interface TruckingTransportOrderConfirmRequest {
  id: string;
  note: string;
  /** A manager's reason to record it although the haulier's insurance or licence ended, or it is an unreliable VAT payer (Owl Council 4, K2) */
  overrideReason?: string;
}

interface TruckingTripResponse {
  trip: TripDetail;
}

// Records the haulier's confirmation given by phone or e-mail.
export const truckingTransportOrderConfirm = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/trips/:id/transport-order/confirm" },
  async ({ id, note, overrideReason }: TruckingTransportOrderConfirmRequest): Promise<TruckingTripResponse> => {
    return { trip: await transportOrderService.confirm(requireRole(), id, note, overrideReason) };
  },
);

interface TruckingCmrPdfRequest {
  id: string;
}

// The CMR (consignment note) of a consignment.
export const truckingCmrPdf = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/consignments/:id/cmr" },
  async ({ id }: TruckingCmrPdfRequest): Promise<TruckingFileResponse> => {
    return { file: await transportOrderService.cmr(requireRole(), id) };
  },
);
