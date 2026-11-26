import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { rateService } from "../services/rate.service";
import type { RateRequest, RateResponse } from "../interfaces/interfaces";

/**
 * Internal API for Sales: the rating of POST /trucking/rate, for the road part of a quote (the
 * Sales editor's road pricing) and the overnight tariff check, which call it as the quote's user.
 * The public endpoint is behind Trucking Concept's guard (encore.service.ts), Sales' own endpoints
 * are not: they call this one (Owl Council 3, T1).
 */
export const _internalTruckingRate = api(
  { expose: false, auth: true, method: "POST", path: "/internal/trucking/rate" },
  async (req: RateRequest): Promise<RateResponse> => {
    return rateService.rate(getAuthData()!.companyID, req);
  },
);
