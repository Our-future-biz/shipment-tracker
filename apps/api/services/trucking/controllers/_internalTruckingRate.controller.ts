import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { rateService } from "../services/rate.service";
import type { TruckingRateRequest, RateResponse } from "../interfaces/interfaces";

interface InternalRateRequest extends TruckingRateRequest {
  /** The quote the road part is priced for: a lane nobody prices counts it once (Owl Council 4, F10) */
  quoteNumber?: string;
}

/**
 * Internal API for Sales: the rating of POST /trucking/rate, for the road part of a quote (the
 * Sales editor's road pricing) and the overnight tariff check, which call it as the quote's user.
 * The public endpoint is behind Trucking's guard (encore.service.ts), Sales' own endpoints
 * are not: they call this one (Owl Council 3, T1). Only Sales' road pricing asks for the offered levels
 * (offeredOnly); the overnight check rates every named level, so a quote priced on a level switched off
 * since is still checked against its tariffs.
 */
export const _internalTruckingRate = api(
  { expose: false, auth: true, method: "POST", path: "/internal/trucking/rate" },
  async (req: InternalRateRequest): Promise<RateResponse> => {
    const companyId = getAuthData()!.companyID;
    return req.offeredOnly === true ? rateService.rateOffered(companyId, req, req.quoteNumber) : rateService.rate(companyId, req);
  },
);
