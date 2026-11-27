import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { requireRole } from "../../../lib/rbac";
import { claimService } from "../services/claim.service";
import type { TruckingClaimState } from "../interfaces/interfaces";

// Internal API of the trucking service (Owl Council 3, D15): a claim against a haulier decided on a
// delivery exception is filed in its job's claims file, where it is accepted, rejected or withdrawn;
// Trucking reads where its claims stand when it matches the haulier's invoices.

interface TruckingClaimFileRequest {
  truckingExceptionId: string;
  shipmentId: string;
  haulierCustomerId: string;
  supplier: string & MaxLen<300>;
  reason: string & MaxLen<2000>;
  amount: number;
  currency: string & MaxLen<3>;
}

interface TruckingClaimFileResponse {
  claimId: string;
  /** false when it was filed before (a send repeated) */
  filed: boolean;
}

/** Files the claim as a claim on costs, open, as the user who decided it; once per exception. */
export const _internalTruckingClaimFile = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/trucking-claims" },
  async (req: TruckingClaimFileRequest): Promise<TruckingClaimFileResponse> => claimService.fileTruckingClaim(requireRole(), req),
);

interface TruckingClaimStatesRequest {
  exceptionIds: string[] & MaxLen<2000>;
}

interface TruckingClaimStatesResponse {
  /** The claims filed from those exceptions (a deleted one says so); one not filed yet is left out. */
  claims: TruckingClaimState[];
}

export const _internalTruckingClaimStates = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/trucking-claim-states" },
  async ({ exceptionIds }: TruckingClaimStatesRequest): Promise<TruckingClaimStatesResponse> => ({
    claims: await claimService.truckingClaimStates(getAuthData()!.companyID, exceptionIds),
  }),
);
