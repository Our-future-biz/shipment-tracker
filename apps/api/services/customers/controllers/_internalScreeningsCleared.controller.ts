import { api } from "encore.dev/api";
import type { Max, Min } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { ScreeningsCleared } from "../interfaces/interfaces";
import { screeningService } from "../services/screening.service";

interface ScreeningsClearedRequest {
  /** From this moment (ISO) */
  from: string;
  /** Until before this one (ISO); up to now when left out */
  to?: string;
  /** At most this many, the newest; 0 only counts them */
  limit: number & Min<0> & Max<10001>;
}

/** Internal: the sanctions matches of the caller's company that a manager set back to clear, for the audit of Trucking → Managers (Owl Council 4, m8). */
export const _internalScreeningsCleared = api(
  { expose: false, auth: true, method: "POST", path: "/internal/customers/screenings-cleared" },
  async ({ from, to, limit }: ScreeningsClearedRequest): Promise<ScreeningsCleared> => screeningService.cleared(getAuthData()!.companyID, from, to, limit),
);
