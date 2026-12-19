import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { businessDay } from "../../../lib/businessDate";
import { czHolidays } from "../lib/czHolidays";
import { PODS_OUT_MAX, reportsRepository, type ReportScope } from "../repositories/reports.repository";
import { rateGapRepository } from "../repositories/rateGap.repository";
import { tariffRepository } from "../repositories/tariff.repository";
import { haulierRepository } from "../repositories/haulier.repository";
import type { FileDownload, HaulierStatus, TruckingSettings } from "../interfaces/interfaces";
import type { CoverageGap, DepartmentResult, MarginRow, TruckingKpi, TruckingMonthEnd, TruckingReport } from "../interfaces/reports.interfaces";
import { monthOf, trendWeeks } from "../lib/monthEnd";
import { buildKpis, departmentResult, firstAttemptKpi, haulierScores, marginKpi, marginTables, onTimeKpi, resolvePeriod, withCancelledCharges, type FillTrip, type HaulierAmount, type ReportPeriod } from "../lib/reportCalc";
import { buildReportWorkbook } from "../lib/reportWorkbook";
import { coverageGapItem } from "../lib/rateGaps";
import { isManager } from "../lib/roles";
import { findZone } from "../lib/rateEngine";
import { assess, toProfile } from "./haulier.service";
import { eurRate } from "./rate.service";
import { accrualMonth, accrualMonthService } from "./accrualMonth.service";
import { screeningsOf } from "./screeningRead";
import { settingsService } from "./settings.service";
import { haulierClaims } from "../lib/haulierClaims";

// The Reports tab of Trucking (Phase 7): the grouped queries of the period (reports repository),
// the company's holidays, hauliers and ČNB rates they need, and the KPIs, margin tables, haulier
// scorecard, coverage gaps and department result worked out of them (lib/reportCalc.ts). Read
// only; any user of the company - the margin, the department result and the month-end managers only
// (Council Outlay 16, D20).

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MAX_GAPS = 50;

type Query = { from?: string; to?: string };

/** The report with every part in it, before the caller's role is looked at. */
interface WholeReport extends TruckingReport {
  marginByCustomer: MarginRow[];
  marginByLane: MarginRow[];
  marginByServiceLevel: MarginRow[];
  department: DepartmentResult;
}

/** The report for anyone but a manager: the service figures, without the margin and the department result (Council Outlay 16, D20). */
const withoutMargins = (r: TruckingReport): TruckingReport => ({
  ...r,
  kpis: r.kpis.filter((k) => k.key !== "margin"),
  marginByCustomer: null,
  marginByLane: null,
  marginByServiceLevel: null,
  department: null,
});

class ReportsService {
  /** The whole report of a period. What leaves the service goes through reportFor, which looks at the role. */
  async report(companyId: string, q: Query, now = new Date()): Promise<WholeReport> {
    const period = resolvePeriod(q.from, q.to, now);
    if ("error" in period) throw APIError.invalidArgument(period.error);
    const today = businessDay(now);
    const settings = await settingsService.get(companyId);
    const { scope, charged } = await this.withRates(await this.withClaims({ companyId, period, factors: settings.factors, floor: settings.marginFloor }));
    const r = reportsRepository;
    const [delivered, margins, podPairs, perf, costs, failedReasons, podOpen, fillRows, exceptions, claims, invoicesBlocked, invoiceDifferences, internal, gaps, zoneOf, takenOff, pickups, answers, noShows, cancelled] =
      await Promise.all([
        r.deliveredGroups(scope),
        r.marginGroups(scope),
        r.podPairs(scope),
        r.haulierPerf(scope),
        r.haulierCosts(scope),
        r.failedReasons(scope),
        r.podOpen(companyId),
        r.fillTrips(companyId, period),
        r.exceptionGroups(companyId, period),
        r.claims(companyId, period),
        r.invoicesBlocked(companyId),
        r.invoiceDifferences(companyId, period),
        r.internalGroups(companyId, period),
        this.gaps(companyId, period),
        this.zones(companyId, today),
        r.takenOff(companyId, period),
        r.pickupPerf(companyId, period),
        r.orderAnswers(companyId, period, today),
        r.noShows(companyId, period),
        r.cancelledCharges(scope),
      ]);

    const haulierIds = [...new Set([...perf, ...costs, ...podOpen, ...claims, ...invoicesBlocked, ...invoiceDifferences, ...takenOff, ...pickups, ...answers, ...noShows].map((x) => x.haulierId).filter((x): x is string => !!x))];
    const firstDay = [period.from, ...podPairs.map((p) => p.deliveredDay), ...podOpen.map((p) => p.deliveredDay)].sort()[0]!;
    const [holidays, hauliers, eur] = await Promise.all([czHolidays(companyId, firstDay, today), this.hauliers(companyId, haulierIds, today), this.eurRates([...claims, ...invoiceDifferences, ...charged])]);

    const levelLabels = new Map(settings.serviceLevels.map((l) => [l.code as string, l.label]));
    const fillTrips: FillTrip[] = fillRows.map((t) => ({ kind: t.kind, ldm: t.ldm, kg: t.kg, palletPlaces: t.palletPlaces, capacity: capacityOf(settings, t.vehicleTypeCode) }));
    return {
      from: period.from,
      to: period.to,
      kpis: buildKpis({ delivered, cancelled, podPairs, podOpen, fillTrips, exceptions, failedReasons, holidays, levelLabels, haulierNames: hauliers.names }, today),
      ...marginTables(margins, levelLabels, zoneOf),
      hauliers: haulierScores({ perf, costs, podPairs, claims, invoicesBlocked, invoiceDifferences, takenOff, pickups, answers, noShows, holidays, eur, names: hauliers.names, statuses: hauliers.statuses }),
      coverageGaps: gaps,
      department: departmentResult(delivered, internal, charged, eur, claims, cancelled),
    };
  }

  /**
   * The service and margin figures of a period by the rules of `report`, without the rest of it (the managers' result
   * line). The margins are in it: for managers only.
   */
  async headline(companyId: string, q: Query, now = new Date()): Promise<{ period: ReportPeriod; delivered: number; onTime: TruckingKpi; firstAttempt: TruckingKpi; margin: TruckingKpi }> {
    const period = resolvePeriod(q.from, q.to, now);
    if ("error" in period) throw APIError.invalidArgument(period.error);
    const settings = await settingsService.get(companyId);
    const { scope } = await this.withRates(await this.withClaims({ companyId, period, factors: settings.factors, floor: settings.marginFloor }));
    const [delivered, cancelled, failedReasons] = await Promise.all([reportsRepository.deliveredGroups(scope), reportsRepository.cancelledCharges(scope), reportsRepository.failedReasons(scope)]);
    return {
      period,
      delivered: delivered.reduce((n, g) => n + g.delivered, 0),
      onTime: onTimeKpi(delivered, new Map()),
      firstAttempt: firstAttemptKpi(delivered, failedReasons),
      margin: marginKpi(delivered, cancelled),
    };
  }

  /**
   * Trucking's month-end (Owl Council 3, F1 · M6): the haulier costs to accrue for `month` (done by its
   * last day, not in the books; as stored once the month is closed), the PODs still out, and the 13-week trend to today.
   */
  async monthEnd(companyId: string, month: unknown, now = new Date()): Promise<TruckingMonthEnd> {
    const today = businessDay(now);
    const { month: m, to: monthEnd } = accrualMonth(month, now);
    const settings = await settingsService.get(companyId);
    const weeks = trendWeeks(today);
    const { scope } = await this.withRates(await this.withClaims({ companyId, period: { from: weeks[0]!, to: today }, factors: settings.factors, floor: settings.marginFloor }));
    const [accrual, podsOut, delivered, cancelled] = await Promise.all([
      accrualMonthService.of(companyId, m, monthEnd),
      reportsRepository.podsOut(companyId, monthEnd),
      reportsRepository.weeklyTrend(scope),
      reportsRepository.cancelledCharges(scope),
    ]);
    // The cancellation charges in the week they were cancelled, as the margin tables and the department result count them.
    const weekly = withCancelledCharges(delivered, cancelled);
    const byWeek = new Map(weekly.map((w) => [w.week, w]));
    const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);
    return {
      month: m,
      monthEnd,
      ...accrual,
      canClose: !accrual.closed && m < monthOf(today),
      // One more than the list holds is read, so a cut list is said, never taken for the whole (Test Council S11-11).
      podsOut: podsOut.slice(0, PODS_OUT_MAX),
      podsOutCut: podsOut.length > PODS_OUT_MAX,
      trend: weeks.map((week) => {
        const w = byWeek.get(week);
        const sell = w?.sellCzk ?? 0;
        const cost = w?.costCzk ?? 0;
        return {
          week,
          delivered: w?.delivered ?? 0,
          onTimePercent: w ? pct(w.onTime, w.promised) : null,
          sellCzk: Math.round(sell * 100) / 100,
          costCzk: Math.round(cost * 100) / 100,
          marginCzk: Math.round((sell - cost) * 100) / 100,
          marginPercent: w && w.margined ? pct(sell - cost, sell) : null,
        };
      }),
    };
  }

  /** The report as `role` may see it: the margin and the department result go to managers only (Council Outlay 16, D20). */
  async reportFor(companyId: string, role: string | undefined | null, q: Query, now = new Date()): Promise<TruckingReport> {
    const report = await this.report(companyId, q, now);
    return isManager(role) ? report : withoutMargins(report);
  }

  async exportReport(companyId: string, role: string | undefined | null, q: Query): Promise<FileDownload> {
    const report = await this.reportFor(companyId, role, q);
    const bytes = await buildReportWorkbook(report);
    return { fileName: `trucking-report-${report.from}-${report.to}.xlsx`, fileBase64: bytes.toString("base64"), contentType: XLSX };
  }

  /**
   * The scope with the claims accepted against its trips and partner deliveries (in the price's currency): a claim counts
   * once, in the haulier cost, so one accepted before the haulier's invoice is in is taken off the estimate, as the
   * invoice is matched against the price less it. The claims files are Shipments': when they cannot be read the
   * estimates go without them, and that is logged.
   */
  private async withClaims(scope: ReportScope): Promise<ReportScope> {
    const targets = await reportsRepository.claimTargets(scope);
    if (!targets.length) return scope;
    try {
      const claims = await haulierClaims.claimsFor(scope.companyId, targets);
      return { ...scope, acceptedClaims: Object.fromEntries([...claims].filter(([, c]) => c.accepted > 0).map(([id, c]) => [id, c.accepted])) };
    } catch (err) {
      log.warn(err, "trucking reports: the claims files could not be read; the estimates keep the accepted claims in", { companyId: scope.companyId });
      return scope;
    }
  }

  /**
   * The scope with the ČNB EUR rate of each delivery day an EUR exception charged to a Road customer is from: those
   * charges are part of the consignment's sell (its margin), as the job's selling lines have them. A day without a
   * rate leaves its charge out of the margin, as the department result leaves it out. Rates that cannot be read are
   * none (logged): the month-end's accruals and PODs still out never wait for them. The charged exceptions read come
   * back too, for the department result.
   */
  private async withRates(scope: ReportScope): Promise<{ scope: ReportScope; charged: HaulierAmount[] }> {
    const charged = await reportsRepository.chargedExceptions(scope.companyId, scope.period);
    const rates = await this.eurRates(charged).catch((err: unknown) => {
      log.warn(err, "trucking reports: the ČNB EUR rates could not be read; EUR exceptions charged to customers are left out of the margins", { companyId: scope.companyId });
      return null;
    });
    if (!rates) return { scope, charged };
    const known = [...rates].filter((e): e is [string, number] => e[1] !== null);
    return { scope: known.length ? { ...scope, eurRates: Object.fromEntries(known) } : scope, charged };
  }

  /** The period's coverage gaps; none (logged) when they cannot be read. */
  private async gaps(companyId: string, period: ReportPeriod): Promise<CoverageGap[]> {
    try {
      return (await rateGapRepository.lastIn(companyId, period.from, period.to, MAX_GAPS)).map(coverageGapItem);
    } catch (err) {
      log.warn("coverage gaps could not be read", { companyId, err: String(err) });
      return [];
    }
  }

  /** The zone of a postcode in the Standard sell list binding today (LTL, else FTL); null when none. */
  private async zones(companyId: string, today: string): Promise<(postcode: string) => string | null> {
    const sell = await tariffRepository.list(companyId, { side: "SELL" });
    const standard = ["LTL", "FTL"].map((s) => sell.find((t) => t.scope === s && !t.ownerCustomerId)).filter((t) => !!t);
    const versions = standard.length ? await tariffRepository.bindingOn(companyId, standard.map((t) => t.id), today) : [];
    const version = standard.map((t) => versions.find((v) => v.tariffId === t.id)).find((v) => !!v);
    return (postcode) => (version ? (findZone(version.input.zones, postcode)?.code ?? null) : null);
  }

  /** Names (Customer Database) and current status (profile and sanctions screening) of the hauliers. */
  private async hauliers(companyId: string, ids: string[], today: string): Promise<{ names: Map<string, string>; statuses: Map<string, HaulierStatus> }> {
    if (!ids.length) return { names: new Map(), statuses: new Map() };
    const [{ hauliers }, profiles, screenings] = await Promise.all([
      customers._internalHaulierList({ ids }),
      haulierRepository.findMany(companyId, ids),
      screeningsOf(ids),
    ]);
    const profileOf = new Map(profiles.map((p) => [p.profile.customerId, toProfile(p)]));
    return {
      names: new Map(hauliers.map((h) => [h.id, h.companyName])),
      // With the sanctions screening, as the Hauliers tab judges them: a match shows blocked here too.
      statuses: new Map(ids.map((id) => [id, assess(profileOf.get(id) ?? null, today, screenings.get(id)).status])),
    };
  }

  /** The ČNB EUR rate of each day an EUR amount is from. */
  private async eurRates(amounts: HaulierAmount[]): Promise<Map<string, number | null>> {
    const days = [...new Set(amounts.filter((a) => a.currency === "EUR").map((a) => a.day))];
    const rates = await Promise.all(days.map(async (day) => [day, (await eurRate(day))?.rate ?? null] as const));
    return new Map(rates);
  }
}

/** A vehicle type's capacity from the settings; null without one. */
const capacityOf = (settings: TruckingSettings, code: string | null) => {
  const v = code ? settings.vehicleTypes.find((x) => x.code === code) : undefined;
  return v ? { ldm: v.capacityLdm, kg: v.capacityKg, palletPlaces: v.palletPlaces } : null;
};

export const reportsService = new ReportsService();
