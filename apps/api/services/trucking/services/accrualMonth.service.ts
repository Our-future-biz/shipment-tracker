import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { addDays, businessDay } from "../../../lib/businessDate";
import { serviceActor, type ServiceActor } from "../../../lib/outbox/serviceIdentity";
import type { Actor } from "../../../lib/rbac";
import { inTx } from "../db/db";
import type { FileDownload } from "../interfaces/interfaces";
import type { MonthEndAccruals } from "../interfaces/reports.interfaces";
import { czHolidays } from "../lib/czHolidays";
import { accrualRows, accrualTotals, accrualsNow, monthBounds, monthOf, unpricedRows } from "../lib/monthEnd";
import { accrualClosesOn, monthBefore, monthName } from "../lib/managersMoney";
import { buildMonthEndWorkbook } from "../lib/monthEndWorkbook";
import { requireManager } from "../lib/roles";
import { userName } from "../lib/users";
import { accrualMonthRepository } from "../repositories/accrualMonth.repository";
import { appendEvent } from "../repositories/event.repository";
import { reportsRepository } from "../repositories/reports.repository";
import type { TruckingAccrualMonthRecord } from "../schemas/accrualMonth.schema";

// The haulier accrual of a month: live until it is closed, then as it was stored (Owl Council 4, F8 · K9 (a)). A manager
// closes it once the month is over; on the 3rd working day of the next one the app does, if nobody did.

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** Who closed a month nobody closed. */
export const CLOSED_BY_APP = "the app";

/** "2026-11" and its days; this month when none is given. */
export function accrualMonth(month: unknown, now: Date): { month: string; from: string; to: string } {
  const m = typeof month === "string" && month.trim() ? month.trim() : monthOf(businessDay(now));
  const bounds = monthBounds(m);
  if (!bounds) throw APIError.invalidArgument("The month must be YYYY-MM");
  return { month: m, ...bounds };
}

const closedView = (r: TruckingAccrualMonthRecord): MonthEndAccruals => ({
  accruals: r.rows,
  accrualTotals: r.totals,
  unpriced: r.unpriced,
  closed: { at: r.closedAt.toISOString(), by: r.closedBy, byApp: !r.closedByUserId },
});

class AccrualMonthService {
  /** What is to accrue now. A partner's name is not on its delivery: the Customer Database gives it. */
  private async live(companyId: string, monthEnd: string, as?: ServiceActor): Promise<MonthEndAccruals> {
    const sources = await reportsRepository.accrualSources(companyId, monthEnd);
    const unnamed = [...new Set(sources.flatMap((s) => (s.haulierName ? [] : (s.haulierId ?? []))))];
    const named = unnamed.length ? (await customers._internalHaulierList({ ids: unnamed }, as ? { authData: as } : undefined)).hauliers : [];
    const names = new Map(named.map((h) => [h.id, h.companyName]));
    const withNames = sources.map((s) => (s.haulierName || !s.haulierId ? s : { ...s, haulierName: names.get(s.haulierId) ?? "" }));
    const accruals = accrualRows(withNames);
    return { accruals, accrualTotals: accrualTotals(accruals), unpriced: unpricedRows(withNames), closed: null };
  }

  /** As it was closed, each row with where it stands now; as it is, while the month is open. */
  async of(companyId: string, month: string, monthEnd: string): Promise<MonthEndAccruals> {
    const closed = await accrualMonthRepository.find(companyId, month);
    if (!closed) return this.live(companyId, monthEnd);
    const view = closedView(closed);
    return { ...view, accruals: accrualsNow(view.accruals, await reportsRepository.accrualSources(companyId, monthEnd)) };
  }

  private async store(companyId: string, about: { month: string; to: string }, accrual: MonthEndAccruals, by: { name: string; userId: string | null }): Promise<boolean> {
    return inTx(async (tx) => {
      const row = await accrualMonthRepository.insert(tx, {
        companyId,
        month: about.month,
        monthEnd: about.to,
        rows: accrual.accruals,
        totals: accrual.accrualTotals,
        unpriced: accrual.unpriced,
        closedBy: by.name,
        closedByUserId: by.userId,
      });
      if (!row) return false;
      const sums = accrual.accrualTotals.byCurrency.map((t) => `${t.amount} ${t.currency}`).join(" + ");
      const n = accrual.accruals.length;
      await appendEvent(tx, companyId, {
        kind: "accrual_month_closed",
        byUserId: by.userId,
        byName: by.name,
        payload: {
          changes: {},
          summary: `Haulier accrual of ${monthName(about.month)} closed: ${n ? `${n} cost${n === 1 ? "" : "s"}, ${sums} without VAT` : "nothing to accrue"}${accrual.unpriced.length ? `; ${accrual.unpriced.length} without a price not accrued` : ""}`,
          facts: { month: about.month },
        },
      });
      return true;
    });
  }

  /** Manager. Stores the month's list as it stands now; refused while the month runs, and once it is closed. */
  async close(actor: Actor, rawMonth: unknown, now = new Date()): Promise<void> {
    requireManager(actor.role, "close the month's haulier accrual");
    const about = accrualMonth(rawMonth, now);
    if (about.month >= monthOf(businessDay(now))) throw APIError.failedPrecondition(`${monthName(about.month)} is not over yet: it can be closed from the first day of the next month`);
    if (await accrualMonthRepository.find(actor.companyID, about.month)) throw APIError.failedPrecondition(`${monthName(about.month)} is closed already`);
    const accrual = await this.live(actor.companyID, about.to);
    if (!(await this.store(actor.companyID, about, accrual, { name: await userName(actor.userID), userId: actor.userID || null }))) {
      throw APIError.aborted(`${monthName(about.month)} was closed meanwhile`);
    }
  }

  /**
   * The daily job: last month, for every company that has not closed it by its 3rd working day. One that fails is added
   * to `missed` and tried again the next day. Answers how many it closed, of how many companies it went through.
   */
  async closeDue(now = new Date(), missed: string[] = []): Promise<{ closed: number; companies: number }> {
    const today = businessDay(now);
    const about = accrualMonth(monthBefore(monthOf(today)), now);
    let closed = 0;
    const companies = await accrualMonthRepository.companiesToClose(about.month, about.to);
    for (const companyId of companies) {
      try {
        if (today < accrualClosesOn(about.month, await czHolidays(companyId, about.to, addDays(about.to, 20)))) continue;
        if (await this.store(companyId, about, await this.live(companyId, about.to, await serviceActor(companyId)), { name: CLOSED_BY_APP, userId: null })) closed++;
      } catch (err) {
        log.error(err, "trucking: the month's haulier accrual was not closed", { companyId, month: about.month });
        missed.push(companyId);
      }
    }
    return { closed, companies: companies.length };
  }

  /** The month's list as an Excel workbook: what was stored once it is closed, else what it is now. */
  async exportMonth(companyId: string, rawMonth: unknown, now = new Date()): Promise<FileDownload> {
    const about = accrualMonth(rawMonth, now);
    const closed = await accrualMonthRepository.find(companyId, about.month);
    const bytes = await buildMonthEndWorkbook(about, closed ? closedView(closed) : await this.live(companyId, about.to), now);
    return { fileName: `haulier-accrual-${about.month}${closed ? "" : "-not-closed"}.xlsx`, fileBase64: bytes.toString("base64"), contentType: XLSX };
  }
}

export const accrualMonthService = new AccrualMonthService();
