import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { SailingBoxPlan } from "../interfaces/interfaces";
import { loadingPlanService } from "../services/loadingPlan.service";

/**
 * Internal API of the warehouse service (Council Outlay 19, W7): the loading plan saved last for the box of any of these
 * Co-Loading sailings, for the people who stuff it. Read only; the company from the caller's auth.
 */
export const _internalSailingBoxPlan = api(
  { expose: false, auth: true, method: "POST", path: "/internal/loading-planner/sailing-box-plan" },
  async ({ sailingIds }: { sailingIds: (string & MaxLen<40>)[] & MaxLen<50> }): Promise<{ box: SailingBoxPlan | null }> => {
    return { box: await loadingPlanService.ofSailings(getAuthData()!.companyID, sailingIds) };
  },
);
