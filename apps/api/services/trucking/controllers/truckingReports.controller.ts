import { api, type Query } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { requireRole } from "../../../lib/rbac";
import { requireManager } from "../lib/roles";
import { accrualMonthService } from "../services/accrualMonth.service";
import { reportsService } from "../services/reports.service";
import type { FileDownload } from "../interfaces/interfaces";
import type { TruckingMonthEnd, TruckingReport } from "../interfaces/reports.interfaces";

interface TruckingReportRequest {
  /** YYYY-MM-DD (Prague), first day included; default 6 days before `to`. */
  from?: Query<string>;
  /** YYYY-MM-DD (Prague), last day included; default today. At most 366 days. */
  to?: Query<string>;
}

// Reports tab: the KPIs of the period (delivered date, Prague), the margin tables, the haulier
// scorecard, the coverage gaps and the department result. Any logged-in user of the company (all
// users see buy prices); the margin and the department result go to managers only (Council Outlay 16, D20).
export const truckingReport = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/reports" },
  async ({ from, to }: TruckingReportRequest): Promise<{ report: TruckingReport }> => {
    const { companyID, role } = getAuthData()!;
    return { report: await reportsService.reportFor(companyID, role, { from, to }) };
  },
);

// The same report as an Excel workbook (sheets KPIs, Margin by customer / lane / service level,
// Hauliers, Coverage gaps, Department); without the margin and department sheets for anyone but a manager (D20).
export const truckingReportExport = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/reports/export" },
  async ({ from, to }: TruckingReportRequest): Promise<{ file: FileDownload }> => {
    const { companyID, role } = getAuthData()!;
    return { file: await reportsService.exportReport(companyID, role, { from, to }) };
  },
);

interface TruckingMonthEndRequest {
  /** YYYY-MM; default this month (Prague) */
  month?: Query<string>;
}

// Month-end (Owl Council 3, F1 · M6): the haulier costs to accrue (done by the month's last day, no haulier
// invoice in), the PODs still out and the 13-week trend. Managers only (Council Outlay 16, D20).
export const truckingMonthEnd = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/reports/month-end" },
  async ({ month }: TruckingMonthEndRequest): Promise<{ monthEnd: TruckingMonthEnd }> => {
    const { companyID, role } = getAuthData()!;
    requireManager(role, "see Trucking's month-end");
    return { monthEnd: await reportsService.monthEnd(companyID, month) };
  },
);

// Closes the month's haulier accrual (Owl Council 4, F8 · K9): its list, sums, who and when are stored and never change. Managers only, once the month is over.
export const truckingMonthEndClose = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/reports/month-end/:month/close" },
  async ({ month }: { month: string }): Promise<{ monthEnd: TruckingMonthEnd }> => {
    const actor = requireRole();
    await accrualMonthService.close(actor, month);
    return { monthEnd: await reportsService.monthEnd(actor.companyID, month) };
  },
);

// The month's haulier accrual as an Excel workbook (sheets To accrue, Sums, Without a price): as it was closed, else as it is now. Managers only.
export const truckingMonthEndExport = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/reports/month-end/export" },
  async ({ month }: TruckingMonthEndRequest): Promise<{ file: FileDownload }> => {
    const { companyID, role } = getAuthData()!;
    requireManager(role, "see Trucking's month-end");
    return { file: await accrualMonthService.exportMonth(companyID, month) };
  },
);
