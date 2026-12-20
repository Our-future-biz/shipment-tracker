import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { addDays, businessDay, businessInstant, isRealYmd } from "../../../lib/businessDate";
import { userRefs } from "../../../lib/userNames";
import type { FileDownload } from "../interfaces/interfaces";
import type { TruckingAudit, TruckingAuditKey, TruckingAuditList, TruckingAuditRow } from "../interfaces/managers.interfaces";
import { formatDay } from "../lib/format";
import { AUDIT_EXPORT_LIMIT, AUDIT_LABELS, AUDIT_LIST_LIMIT, auditFigures, auditRow, clearingRow } from "../lib/managersAudit";
import { buildAuditWorkbook } from "../lib/managersAuditWorkbook";
import { auditCounts, auditEvents, type AuditEvent, type AuditPeriod } from "../repositories/event.repository";
import { tariffRepository } from "../repositories/tariff.repository";
import { AUDIT_DAYS } from "../lib/managersLimits";
import { periodDays, REPORT_MAX_DAYS } from "../lib/reportCalc";

// The audit line of Trucking → Managers and the list behind each of its figures (Council Outlay 16, step 7), of the last
// 7 days or of any period, also in Excel (Owl Council 4, K25). READ ONLY, and the whole company's: the FTL / LTL switch
// does not narrow it.

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const CLEARINGS_UNREAD = "sanctions matches cleared in the Customer Database";

/** What is asked for: a figure (null for all of them), and the Prague days, both included; without days the last 7, today among them. */
export interface AuditAsk {
  key: TruckingAuditKey | null;
  from?: string;
  to?: string;
}

/** Today and the six days before it, as Reports and the result line count them (Owl Council 4, K28). */
export const lastDays = (now: Date): AuditPeriod => ({ from: businessInstant(addDays(businessDay(now), 1 - AUDIT_DAYS), "00:00"), to: now });

function periodOf({ from, to }: AuditAsk, now: Date): { days: { from: string; to: string } | null; period: AuditPeriod } {
  if (!from && !to) return { days: null, period: lastDays(now) };
  if (!from || !to || !isRealYmd(from) || !isRealYmd(to)) throw APIError.invalidArgument("The period must be two days as YYYY-MM-DD");
  if (from > to) throw APIError.invalidArgument("The period must start before it ends");
  // As Reports: each figure filters every event of the period.
  if (periodDays({ from, to }) > REPORT_MAX_DAYS) throw APIError.invalidArgument(`The period can be at most ${REPORT_MAX_DAYS} days`);
  return { days: { from, to }, period: { from: businessInstant(from, "00:00"), to: businessInstant(addDays(to, 1), "00:00") } };
}

/** The hauliers named in the events; without the Customer Database the rows are still listed. */
async function haulierNames(events: readonly AuditEvent[]): Promise<Map<string, string>> {
  const ids = [...new Set(events.filter((e) => /^(haulier|profile)_/.test(e.kind) && !e.payload.facts?.invoiceId).flatMap((e) => e.customerId ?? []))];
  if (!ids.length) return new Map();
  try {
    return new Map((await customers._internalHaulierList({ ids })).hauliers.map((h) => [h.id, h.companyName]));
  } catch (err) {
    log.warn("trucking: managers audit without the hauliers' names", { error: err instanceof Error ? err.message : String(err) });
    return new Map();
  }
}

/** The sanctions matches cleared, which the Customer Database keeps; null when it could not be asked. */
async function clearings({ from, to }: AuditPeriod, limit: number): Promise<{ count: number; rows: TruckingAuditRow[] } | null> {
  try {
    const read = await customers._internalScreeningsCleared({ from: from.toISOString(), to: to.toISOString(), limit });
    const names = await userRefs([...new Set(read.clearings.flatMap((c) => c.byUserId ?? []))]);
    return { count: read.count, rows: read.clearings.map((c) => clearingRow(c, names.get(c.byUserId ?? "")?.name ?? "")) };
  } catch (err) {
    log.warn("trucking: managers audit without the sanctions matches cleared", { error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

class TruckingManagersAuditService {
  async line(companyId: string, now = new Date()): Promise<TruckingAudit> {
    const period = lastDays(now);
    const [counts, cleared] = await Promise.all([auditCounts(companyId, period), clearings(period, 0)]);
    return { days: AUDIT_DAYS, items: auditFigures({ ...counts, sanctions_cleared: cleared?.count }), notKnown: cleared ? [] : [CLEARINGS_UNREAD] };
  }

  async list(companyId: string, ask: AuditAsk, now = new Date(), limit = AUDIT_LIST_LIMIT): Promise<TruckingAuditList> {
    const { key } = ask;
    const { days, period } = periodOf(ask, now);
    const wantsCleared = !key || key === "sanctions_cleared";
    // One more than is shown tells whether there were more.
    const [counts, events, cleared] = await Promise.all([
      auditCounts(companyId, period),
      key === "sanctions_cleared" ? [] : auditEvents(companyId, key, period, limit + 1),
      clearings(period, wantsCleared ? limit + 1 : 0),
    ]);
    const tariffs = events.some((e) => e.payload.tariffId) ? await tariffRepository.list(companyId, {}) : [];
    const names = { hauliers: await haulierNames(events), tariffs: new Map(tariffs.map((t) => [t.id, t.name])) };
    const rows = [...events.map((e) => auditRow(e, names)), ...(cleared?.rows ?? [])].sort((a, b) => b.at.localeCompare(a.at));
    return {
      period: days,
      days: AUDIT_DAYS,
      figures: auditFigures({ ...counts, sanctions_cleared: cleared?.count }),
      notKnown: cleared ? [] : [CLEARINGS_UNREAD],
      rows: rows.slice(0, limit),
      capped: rows.length > limit,
    };
  }

  /** The same list as an Excel workbook, up to AUDIT_EXPORT_LIMIT rows. */
  async exportList(companyId: string, ask: AuditAsk, now = new Date()): Promise<FileDownload> {
    const list = await this.list(companyId, ask, now, AUDIT_EXPORT_LIMIT);
    const when = list.period ? `${formatDay(list.period.from)} – ${formatDay(list.period.to)}` : `the last ${list.days} days`;
    const bytes = await buildAuditWorkbook(list, `Trucking, ${ask.key ? AUDIT_LABELS[ask.key] : "everything the audit counts"}: ${when}`);
    return { fileName: `trucking-audit-${list.period ? `${list.period.from}_${list.period.to}` : "last-7-days"}.xlsx`, fileBase64: bytes.toString("base64"), contentType: XLSX };
  }
}

export const truckingManagersAuditService = new TruckingManagersAuditService();
