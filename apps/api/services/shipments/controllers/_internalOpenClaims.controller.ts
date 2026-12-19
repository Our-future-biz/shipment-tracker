import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { claimService } from "../services/claim.service";

interface OpenClaimsRequest {
  /** The shipments asked about; ids that are not uuids are left out. */
  shipmentIds: string[] & MaxLen<500>;
  /** ISO: a claim closed since then counts too (Owl Council 4, K24: Trucking keeps the contacts a while after it) */
  closedSince?: string;
}

interface OpenClaimsResponse {
  /** Of those, the shipments with a claim still open - on the cargo (open, notified, with the insurer) or on costs (open). */
  shipmentIds: string[];
}

// Internal API of Warehouse's and Trucking's retention (Review 5, M3): which of these shipments have a claim
// still open. The warehouse erases a driver's name, ID characters and signature 12 months after the WH
// release - not while a claim on the job may still need who took the cargo. READ ONLY. The company is
// the caller's.
export const _internalOpenClaims = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/open-claims" },
  async ({ shipmentIds, closedSince }: OpenClaimsRequest): Promise<OpenClaimsResponse> => {
    return { shipmentIds: await claimService.shipmentsWithOpenClaims(getAuthData()!.companyID, shipmentIds, closedSince ? new Date(closedSince) : undefined) };
  },
);
