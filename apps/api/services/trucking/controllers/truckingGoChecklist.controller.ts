import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import type { GoChecklist } from "../lib/goChecklist";
import { goChecklistOf } from "../services/goChecklist.service";

// Ready for the go (Owl Council 3, step 8): the company's checklist before its Trucking pilot starts. Read only;
// everyone who works in Trucking sees it.
export const truckingGoChecklist = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/go-checklist" },
  async (): Promise<{ checklist: GoChecklist }> => {
    return { checklist: await goChecklistOf(getAuthData()!.companyID) };
  },
);
