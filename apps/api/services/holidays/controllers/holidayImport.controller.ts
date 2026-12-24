import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { holidaysService } from "../services/holidays.service";
import type { HolidayImportResult, HolidayRowInput } from "../interfaces/interfaces";

interface HolidayImportRequest {
  rows: HolidayRowInput[];
  source: string;
}

export const holidayImport = api(
  { expose: true, auth: true, method: "POST", path: "/holidays/import", bodyLimit: 30 * 1024 * 1024 },
  // 30 MiB, as the file read: every list that could be read can be saved.
  async (req: HolidayImportRequest): Promise<HolidayImportResult> => {
    // Managers only: the company's holidays move every lead time in Trucking.
    const actor = requireRole("superadmin", "admin", "manager");
    return holidaysService.import(actor.companyID, actor.userID, req.rows, req.source);
  },
);
