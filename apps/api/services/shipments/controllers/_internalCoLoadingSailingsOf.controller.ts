import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { coLoadingSailingRepository } from "../repositories/coLoadingSailing.repository";

interface SailingsOfRequest {
  shipmentIds: string[] & MaxLen<2000>;
}

interface SailingsOfResponse {
  /** One line per shipment linked to a live sailing. */
  sailings: { shipmentId: string; sailingId: string; serviceId: string; vessel: string; voyage: string }[];
}

/**
 * Internal API of Warehouse Concept (Owl Council 2, T14): the Co-Loading sailing each shipment is
 * linked to, so a warehouse container shows the sailing its houses are booked on. READ ONLY.
 */
export const _internalCoLoadingSailingsOf = api(
  { expose: false, auth: true, method: "POST", path: "/internal/co-loading/sailings-of" },
  async ({ shipmentIds }: SailingsOfRequest): Promise<SailingsOfResponse> => {
    return { sailings: await coLoadingSailingRepository.sailingsOf([...new Set(shipmentIds)], getAuthData()!.companyID) };
  },
);
