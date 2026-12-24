import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { holidaysService } from "../services/holidays.service";

interface HolidaysLastChangeResponse {
  /** When the list last changed (ISO), a deletion included; "" for one never filled */
  at: string;
}

/** Internal API of the holidays service: when the caller's company last changed its holidays, for who keeps figures counted from them. */
export const _internalHolidaysLastChange = api(
  { expose: false, auth: true, method: "GET", path: "/internal/holidays/last-change" },
  async (): Promise<HolidaysLastChangeResponse> => {
    return { at: await holidaysService.lastChange(getAuthData()!.companyID) };
  },
);
