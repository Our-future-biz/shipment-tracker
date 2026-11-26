import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { screeningService } from "../services/screening.service";
import type { PartyScreening } from "../interfaces/interfaces";

/**
 * Internal: the last sanctions screening of the caller's company's customers by id (Owl Council 2,
 * C9), for Shipments to flag a Co-Loading sailing that carries a party not screened or one that
 * matched. Deleted or unknown ones are left out.
 */
export const _internalScreeningOf = api(
  { expose: false, auth: true, method: "POST", path: "/internal/customers/screening-of" },
  async ({ customerIds }: { customerIds: string[] & MaxLen<2000> }): Promise<{ parties: PartyScreening[] }> => {
    return { parties: await screeningService.lastOf(getAuthData()!.companyID, customerIds) };
  },
);
