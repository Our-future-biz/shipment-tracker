import type { TruckingManagersResult } from "../interfaces/managers.interfaces";
import { marginsApproved } from "../repositories/event.repository";
import { lastDays } from "./managersAudit.service";
import { reportsService } from "./reports.service";

// The result line of Trucking → Managers (Owl Council 4, K28 (a)): how the last 7 days went, and what the margins approved
// below the floor came to. READ ONLY, the whole company's; no figure of its own but that last one: the rest is Reports',
// and the line leads there.
class TruckingManagersResultService {
  async lastDays(companyId: string, now = new Date()): Promise<TruckingManagersResult> {
    const { period, delivered, onTime, firstAttempt, margin } = await reportsService.headline(companyId, {}, now);
    return {
      ...period,
      delivered,
      marginCzk: margin.n ? (margin.breakdown.find((p) => p.label === "Margin")?.value ?? null) : null,
      marginPercent: margin.value,
      onTimePercent: onTime.value,
      firstAttemptPercent: firstAttempt.value,
      belowFloor: await marginsApproved(companyId, lastDays(now)),
    };
  }
}

export const truckingManagersResultService = new TruckingManagersResultService();
