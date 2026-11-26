import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { coLoadingServiceService } from "../services/coLoadingService.service";

/**
 * Internal API of Warehouse Concept (Owl Council 2, M11): the share of a box's inside volume the
 * company plans to (Co-Loading Settings; 85 unless changed), so the warehouse's stuffing plan fills
 * a box to the same figure as the Co-Loading box meter.
 */
export const _internalCoLoadingPlanningShare = api(
  { expose: false, auth: true, method: "GET", path: "/internal/co-loading/planning-share" },
  async (): Promise<{ planningVolumePct: number }> => {
    return { planningVolumePct: await coLoadingServiceService.planningVolumePct(getAuthData()!.companyID) };
  },
);
