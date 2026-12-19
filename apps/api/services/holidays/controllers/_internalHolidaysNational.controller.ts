import { api, Query } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { holidaysService } from "../services/holidays.service";

interface HolidaysNationalRequest {
  country: Query<string>; // ISO code, e.g. SK
  from: Query<string>; // YYYY-MM-DD
  to: Query<string>; // YYYY-MM-DD, inclusive
}

interface HolidaysNationalResponse {
  /** Each day, YYYY-MM-DD, sorted. */
  dates: string[];
}

/**
 * Internal API of the holidays service: the national holidays of a country the caller's company
 * uploaded (no regions) between two days. The days set by law, where the app knows them, are in
 * lib/workingDays.ts.
 */
export const _internalHolidaysNational = api(
  { expose: false, auth: true, method: "GET", path: "/internal/holidays/national" },
  async (req: HolidaysNationalRequest): Promise<HolidaysNationalResponse> => {
    return { dates: await holidaysService.nationalDates(getAuthData()!.companyID, req.country, req.from, req.to) };
  },
);
