import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { rateService } from "../services/rate.service";
import type { RateResponse, TruckingRateRequest } from "../interfaces/interfaces";

// The rate calculator (any user; buy prices are visible to all users): sell, buy and internal
// prices of a shipment for each service level, with the margin and the promised delivery date.
// The calculator and Sales' road pricing ask for the offered levels only (offeredOnly); Plan trip
// names the consignment's own level, which is priced even when switched off since, as the trip
// it saves is.
export const truckingRate = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/rate" },
  async (req: TruckingRateRequest): Promise<RateResponse> => {
    const companyId = getAuthData()!.companyID;
    return req.offeredOnly === true ? rateService.rateOffered(companyId, req) : rateService.rate(companyId, req);
  },
);
