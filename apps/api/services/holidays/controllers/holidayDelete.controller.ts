import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { holidaysService } from "../services/holidays.service";

interface HolidayDeleteRequest {
  id: string;
}

interface HolidayDeleteResponse {
  ok: boolean;
}

export const holidayDelete = api(
  { expose: true, auth: true, method: "DELETE", path: "/holidays/:id" },
  async (req: HolidayDeleteRequest): Promise<HolidayDeleteResponse> => {
    // Managers only: the company's holidays move every lead time in Trucking.
    const actor = requireRole("superadmin", "admin", "manager");
    await holidaysService.remove(req.id, actor.companyID, actor.userID);
    return { ok: true };
  },
);
