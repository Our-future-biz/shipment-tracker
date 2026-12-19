import log from "encore.dev/log";
import { addDays, businessDay } from "../../../lib/businessDate";
import type { Actor } from "../../../lib/rbac";
import type { TruckingBankHold, TruckingHaulierSignal, TruckingManagersHauliers } from "../interfaces/managers.interfaces";
import { czHolidays } from "../lib/czHolidays";
import { BANK_HOLD_DAYS, bankHoldUntil } from "../lib/haulierRules";
import { fuelItems, gapItems, haulierCards, haulierDependence, haulierItem, laneDemand, listItem, nextFuelMonth, vatRunItem, type HaulierItem, type HaulierMarks } from "../lib/managersHauliers";
import { userName } from "../lib/users";
import { listsEnding } from "../lib/truckingBell";
import { haulierRepository } from "../repositories/haulier.repository";
import { haulierOpenWorkRepository } from "../repositories/haulierOpenWork.repository";
import { laneDemandRepository } from "../repositories/laneDemand.repository";
import { reportsRepository } from "../repositories/reports.repository";
import { tariffRepository } from "../repositories/tariff.repository";
import { vatRunRepository } from "../repositories/vatRun.repository";
import { fuelIndexService } from "./fuelIndex.service";
import { haulierService } from "./haulier.service";
import { reportsService } from "./reports.service";
import { settingsService } from "./settings.service";
import { GAP_DAYS, LANE_LEAST, SCORE_DAYS, SPEND_DAYS, managersLimits } from "../lib/managersLimits";

// Trucking → Managers, the Hauliers and prices tab (Council Outlay 16, step 6). READ ONLY. Each part is read on its own,
// one after another (one manager must not hold the pool); one that fails is named in `notKnown` and is null on its
// tiles, never a 0 (D29).

const NOT_READ = {
  holidays: "the company's holidays (counting only weekends and public holidays)",
  hauliers: "the hauliers",
  screening: "the sanctions screening",
  work: "what the hauliers have open",
  blocks: "who blocked a haulier, and the bank accounts changed",
  unpaid: "the unpaid haulier invoices",
  vatRun: "the last daily VAT register check",
  marks: "the haulier scorecard",
  lists: "the buy lists",
  fuel: "the fuel index",
  gaps: "the lanes no haulier prices",
  dependence: "how much goes to one haulier",
} as const;

class TruckingManagersHauliersService {
  async hauliers(actor: Actor, only: TruckingHaulierSignal | null, now = new Date()): Promise<TruckingManagersHauliers> {
    const companyId = actor.companyID;
    const today = businessDay(now);
    const notKnown: string[] = [];
    const unread = new Set<TruckingHaulierSignal>();
    /** A part; when it fails, the signals that need it are not known either. */
    const part = async <T>(name: string, needs: readonly TruckingHaulierSignal[], read: () => Promise<T>): Promise<T | null> => {
      try {
        return await read();
      } catch (err) {
        log.warn("trucking: managers hauliers part not read", { part: name, error: err instanceof Error ? err.message : String(err) });
        notKnown.push(name);
        needs.forEach((s) => unread.add(s));
        return null;
      }
    };

    const holidays = (await part(NOT_READ.holidays, [], () => czHolidays(companyId, addDays(today, -1), addDays(today, 40), actor.userID))) ?? [];
    const hauliers = await part(NOT_READ.hauliers, ["blocked", "sanctions", "vat", "papers", "scorecard"], () => haulierService.list(companyId, {}));
    if (hauliers?.some((h) => h.issues.some((i) => i.code === "screening_unread"))) {
      notKnown.push(NOT_READ.screening);
      unread.add("sanctions");
    }
    const notScreened = !hauliers || unread.has("sanctions") ? null : hauliers.filter((h) => h.inUse && h.issues.some((i) => i.code === "not_screened" || i.code === "screening_due")).length;
    const work = await part(NOT_READ.work, ["blocked", "papers"], () => haulierOpenWorkRepository.openWorkOf(companyId, null));
    const profiles = await part(NOT_READ.blocks, [], () => haulierRepository.blockedOrBankChanged(companyId, new Date(now.getTime() - BANK_HOLD_DAYS * 86_400_000)));
    const unpaid = await part(NOT_READ.unpaid, ["vat"], () => haulierOpenWorkRepository.unpaidInvoicesOf(companyId));
    const vatRun = await part(NOT_READ.vatRun, ["vat"], () => vatRunRepository.last(companyId));
    const marks = await part(NOT_READ.marks, ["scorecard"], () => this.marks(companyId, today));
    const lists = await part(NOT_READ.lists, ["lists"], () => this.listsEnding(companyId, today));
    const fuel = await part(NOT_READ.fuel, ["fuel"], async () => {
      const next = nextFuelMonth(today, holidays).first;
      const [months, charging, chargingNext] = [await fuelIndexService.list(companyId), await tariffRepository.chargingFuelByIndex(companyId, today), await tariffRepository.chargingFuelByIndex(companyId, next)];
      return fuelItems(months, { now: charging, next: chargingNext }, today, holidays);
    });
    const gaps = await part(NOT_READ.gaps, ["gaps"], async () => {
      const lanes = laneDemand(await laneDemandRepository.demandSince(companyId, addDays(today, 1 - GAP_DAYS)));
      if (!lanes.length) return [];
      const labels = new Map((await settingsService.get(companyId)).serviceLevels.map((l) => [l.code as string, l.label]));
      return gapItems(lanes, (code) => labels.get(code) ?? code);
    });

    const spent = await part(NOT_READ.dependence, [], async () => {
      const settings = await settingsService.get(companyId);
      const scope = { companyId, period: { from: addDays(today, 1 - SPEND_DAYS), to: today }, factors: settings.factors, floor: settings.marginFloor };
      return reportsRepository.haulierSpend(await reportsService.withClaims(scope), LANE_LEAST);
    });

    const named = new Map((hauliers ?? []).map((h) => [h.customerId, h]));
    const profileOf = new Map((profiles ?? []).map((p) => [p.customerId, p]));
    const items = [
      ...(hauliers ?? []).map((h) => {
        const p = profileOf.get(h.customerId);
        return haulierItem(
          {
            haulier: h,
            work: (work ?? []).filter((w) => w.haulierId === h.customerId),
            block: p?.blocked ? { by: p.blockedBy, at: p.blockedAt, reason: p.blockReason } : null,
            unpaidInvoices: unpaid?.get(h.customerId) ?? 0,
            marks: marks?.get(h.customerId) ?? null,
          },
          today,
        );
      }),
      vatRunItem(vatRun, today),
      // The list of a haulier no longer in use is let to end.
      ...(lists ?? []).filter((e) => named.get(e.customerId)?.inUse !== false).map((e) => listItem(e, named.get(e.customerId)?.companyName ?? "")),
      ...(fuel ?? []),
      ...(gaps ?? []),
    ].filter((i): i is HaulierItem => !!i);

    const holds = (profiles ?? []).filter((p) => p.bankAccountsChangedAt && bankHoldUntil(p.bankAccountsChangedAt) > now);
    // Changes saved before kept the login e-mail: the name is shown, as on the haulier's page.
    const names = new Map<string, string>();
    for (const id of new Set(holds.flatMap((p) => p.bankAccountsChangedByUserId ?? []))) names.set(id, await userName(id));
    const bankHolds = holds
      .flatMap((p): TruckingBankHold[] => {
        const until = bankHoldUntil(p.bankAccountsChangedAt!);
        const h = named.get(p.customerId);
        if (h && !h.inUse && !unpaid?.get(p.customerId)) return [];
        return [
          {
            haulierId: p.customerId,
            name: h?.companyName ?? "",
            changedBy: names.get(p.bankAccountsChangedByUserId ?? "") || p.bankAccountsChangedBy || "",
            changedOn: businessDay(p.bankAccountsChangedAt!),
            until: businessDay(until),
            unpaidInvoices: unpaid && (unpaid.get(p.customerId) ?? 0),
          },
        ];
      })
      .sort((a, b) => (b.unpaidInvoices ?? 0) - (a.unpaidInvoices ?? 0) || a.until.localeCompare(b.until));

    return { asOf: now.toISOString(), limits: managersLimits(), today, ...haulierCards(items, only, unread), notScreened, bankHolds: profiles && bankHolds, dependence: spent && haulierDependence(spent.spend, spent.lanes, (id) => named.get(id)?.companyName), notKnown };
  }

  /** The buy lists whose version ends soon with none after it, by the rule the customers' lists have. */
  private async listsEnding(companyId: string, today: string) {
    const tariffs = await tariffRepository.list(companyId, { side: "BUY" });
    const versions = (await tariffRepository.versionSummaries(companyId, tariffs.map((t) => t.id))).filter((v) => v.activatedAt && !v.supersededAt);
    return listsEnding(tariffs, versions, today, "BUY");
  }

  /** The scorecard's figures of the last days, as Reports counts them. */
  private async marks(companyId: string, today: string): Promise<Map<string, HaulierMarks>> {
    const period = { from: addDays(today, 1 - SCORE_DAYS), to: today };
    const settings = await settingsService.get(companyId);
    const perf = await reportsRepository.haulierPerf({ companyId, period, factors: settings.factors, floor: settings.marginFloor });
    const answers = await reportsRepository.orderAnswers(companyId, period, today);
    const noShows = await reportsRepository.noShows(companyId, period);
    const takenOff = await reportsRepository.takenOff(companyId, period);
    const ids = new Set([...perf, ...answers, ...noShows, ...takenOff].map((x) => x.haulierId));
    return new Map(
      [...ids].map((id): [string, HaulierMarks] => {
        const p = perf.find((x) => x.haulierId === id);
        const a = answers.find((x) => x.haulierId === id);
        return [
          id,
          {
            accepted: { n: a?.confirmed ?? 0, of: a ? a.confirmed + a.rejected + a.noAnswer : 0 },
            onTime: { n: p?.onTime ?? 0, of: p?.measured ?? 0 },
            noShows: noShows.find((x) => x.haulierId === id)?.n ?? 0,
            takenOff: takenOff.find((x) => x.haulierId === id)?.n ?? 0,
          },
        ];
      }),
    );
  }
}

export const truckingManagersHauliersService = new TruckingManagersHauliersService();
