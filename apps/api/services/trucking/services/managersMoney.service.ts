import log from "encore.dev/log";
import { addDays, businessDay, businessInstant } from "../../../lib/businessDate";
import type { Actor } from "../../../lib/rbac";
import { isUuid } from "../../../lib/uuid";
import type { HaulierInvoice, JobHaulierInvoices } from "../interfaces/haulierInvoice.interfaces";
import type { TruckingManagersMoney, TruckingMoneyAmount, TruckingMoneySignal } from "../interfaces/managers.interfaces";
import { exceptionLineText } from "../lib/avizaceRules";
import { czHolidays } from "../lib/czHolidays";
import { exceptionItem, figureOf, gross, internalMonthItem, invoiceItem, isToPay, jobInvoices, moneyCards, monthEndFigure, monthEndItem, monthEndOf, notInPohoda, pohodaItem, repricedItem, type MoneyDays, type MoneyItem, type PriceChange } from "../lib/managersMoney";
import { accrualRows, monthBounds, unpricedRows } from "../lib/monthEnd";
import { accrualMonthRepository } from "../repositories/accrualMonth.repository";
import { consignmentRepository } from "../repositories/consignment.repository";
import { priceChangesAfterOrder } from "../repositories/event.repository";
import { exceptionRepository } from "../repositories/exception.repository";
import { reportsRepository } from "../repositories/reports.repository";
import { tripRepository } from "../repositories/trip.repository";
import { haulierNames } from "./consignment.service";
import { haulierInvoiceService } from "./haulierInvoice.service";
import { internalMonthService } from "./internalMonth.service";
import { REPRICED_SHOWN_DAYS, SETTLED_DAYS, managersLimits } from "../lib/managersLimits";

// Trucking → Managers, the Money tab (Council Outlay 16, step 5): the money only Trucking knows about. READ ONLY. Each
// part is read on its own, one after another (one manager must not hold the pool); one that fails is named in
// `notKnown` and is null on its tiles and figures, never a 0 (D29).


const NOT_READ = {
  holidays: "the company's holidays (counting only weekends and public holidays)",
  invoices: "the haulier invoices",
  claims: "the claims against hauliers (what they owe back)",
  cut: "the oldest haulier invoices (there are too many to read at once, so a figure may be too low)",
  exceptions: "the exceptions",
  repriced: "the prices changed after the order",
  internal: "the internal billing months",
  monthEnd: "the haulier costs to accrue",
} as const;

async function part<T>(name: string, notKnown: string[], read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (err) {
    log.warn("trucking: managers money part not read", { part: name, error: err instanceof Error ? err.message : String(err) });
    notKnown.push(name);
    return null;
  }
}

/** The holidays a wait of a few days, or the month end, may cross. */
const holidaysAround = (companyId: string, today: string, userId: string) => czHolidays(companyId, addDays(today, -40), addDays(today, 40), userId);

const INVOICE_SIGNALS: readonly TruckingMoneySignal[] = ["overdue", "dueSoon", "blocked", "toApprove", "creditOwed", "notInPohoda"];

class TruckingManagersMoneyService {
  async money(actor: Actor, only: TruckingMoneySignal | null, now = new Date()): Promise<TruckingManagersMoney> {
    const companyId = actor.companyID;
    const today = businessDay(now);
    const month = today.slice(0, 7);
    const monthStart = businessInstant(`${month}-01`, "00:00");
    const notKnown: string[] = [];
    const days: MoneyDays = { today, holidays: (await part(NOT_READ.holidays, notKnown, () => holidaysAround(companyId, today, actor.userID))) ?? [] };

    const read = await part(NOT_READ.invoices, notKnown, () => haulierInvoiceService.forMoney(companyId, new Date(now.getTime() - SETTLED_DAYS * 86_400_000)));
    if (read && !read.claimsRead) notKnown.push(NOT_READ.claims);
    if (read?.cut) notKnown.push(NOT_READ.cut);
    const invoices = read?.invoices ?? null;
    const exceptions = await part(NOT_READ.exceptions, notKnown, () => this.exceptions(companyId, monthStart, days));
    const weekAgo = businessInstant(addDays(today, -REPRICED_SHOWN_DAYS), "00:00");
    const prices = await part(NOT_READ.repriced, notKnown, () => this.priceChanges(companyId, weekAgo < monthStart ? weekAgo : monthStart));
    const internal = await part(NOT_READ.internal, notKnown, () => internalMonthService.open(companyId, now));
    const monthEnd = await part(NOT_READ.monthEnd, notKnown, async () => {
      const about = monthEndOf(days);
      const closed = await accrualMonthRepository.find(companyId, about.month);
      if (closed) return monthEndFigure({ rows: closed.rows, unpriced: closed.unpriced.length, closed: true }, about);
      const sources = await reportsRepository.accrualSources(companyId, monthBounds(about.month)!.to);
      return monthEndFigure({ rows: accrualRows(sources), unpriced: unpricedRows(sources).length, closed: false }, about);
    });

    const items = [
      ...(invoices ?? []).map((i) => invoiceItem(i, days)),
      pohodaItem(invoices ?? [], days),
      ...(exceptions?.charged ?? []),
      ...(prices ?? []).map((p) => repricedItem(p, days)),
      ...(internal ?? []).map((m) => internalMonthItem(m, days)),
      monthEnd && monthEndItem(monthEnd),
    ].filter((i): i is MoneyItem => !!i);
    const unread = new Set<TruckingMoneySignal>([
      ...(invoices ? [] : INVOICE_SIGNALS),
      ...(read?.claimsRead ? [] : (["creditOwed"] as const)),
      ...(exceptions ? [] : (["exceptionCharged"] as const)),
      ...(prices ? [] : (["repriced"] as const)),
      ...(internal ? [] : (["internalMonth"] as const)),
      ...(monthEnd ? [] : (["monthEnd"] as const)),
    ]);

    const toPohoda = invoices?.filter(notInPohoda);
    const decided = (action: "RECHARGE" | "CLAIM" | "ABSORB") =>
      invoices &&
      figureOf(invoices.flatMap(({ differenceDecision: d, currency }) => (d?.action === action && new Date(d.at) >= monthStart ? [{ amount: d.amount, currency: d.currency ?? currency }] : [])));
    return {
      asOf: now.toISOString(),
      limits: managersLimits(),
      today,
      figures: {
        toPay: invoices && figureOf(invoices.filter(isToPay).map(gross)),
        paymentNotTracked: invoices && invoices.filter((i) => i.status === "APPROVED" && i.kind === "INVOICE" && !i.paymentTracked).length,
        toApprove: invoices && figureOf(invoices.filter((i) => i.status === "NEEDS_APPROVAL").map(gross)),
        creditOwed: read?.claimsRead ? this.creditOwed(read.invoices) : null,
        exceptionCharged: exceptions && figureAll(exceptions.charged),
        notInPohoda: toPohoda ? toPohoda.length : null,
        monthEnd,
      },
      ...moneyCards(items, only, unread),
      thisMonth: {
        month,
        extrasAbsorbed: exceptions && figureOf(exceptions.absorbed),
        recharged: decided("RECHARGE"),
        claimed: decided("CLAIM"),
        absorbed: decided("ABSORB"),
        repriced: prices && prices.filter((p) => p.at >= monthStart).length,
      },
      notKnown,
    };
  }

  /** On how many invoices something is owed back, and how much. */
  private creditOwed(invoices: readonly HaulierInvoice[]) {
    const owing = invoices.filter((i) => i.creditOwed.length);
    return { ...figureOf(owing.flatMap((i) => i.creditOwed)), count: owing.length };
  }

  /** The exceptions charged to the customer and still open, and what was paid extra to hauliers and absorbed since the 1st. */
  private async exceptions(companyId: string, monthStart: Date, days: MoneyDays): Promise<{ charged: MoneyItem[]; absorbed: TruckingMoneyAmount[] }> {
    const rows = await exceptionRepository.forMoney(companyId, monthStart);
    const charged = rows.filter((e) => e.decision === "CHARGE_CUSTOMER");
    const byId = new Map((await consignmentRepository.findMany(companyId, [...new Set(charged.map((e) => e.consignmentId))])).map((c) => [c.id, c]));
    return {
      charged: charged.map((e) => exceptionItem(e, byId.get(e.consignmentId), exceptionLineText(e), days)),
      absorbed: rows.flatMap((e) => (e.decision === "ABSORB" && e.haulierExtra ? [{ amount: e.haulierExtra, currency: e.haulierExtraCurrency ?? e.currency }] : [])),
    };
  }

  /** The prices changed after the order went out: a run's, or a partner's given the same delivery at another price. */
  private async priceChanges(companyId: string, since: Date): Promise<PriceChange[]> {
    const events = (await priceChangesAfterOrder(companyId, since)).flatMap((e) => {
      const facts = (e.payload.facts ?? {}) as { priceBefore?: { total: number; currency: "CZK" | "EUR" } | null; priceAfter?: { total: number; currency: "CZK" | "EUR" } };
      const amount = (p: { total: number; currency: "CZK" | "EUR" }): TruckingMoneyAmount => ({ amount: p.total, currency: p.currency });
      const before = facts.priceBefore ? amount(facts.priceBefore) : null;
      if (!facts.priceAfter || (before?.amount === facts.priceAfter.total && before.currency === facts.priceAfter.currency)) return [];
      return [{ e, before, after: amount(facts.priceAfter) }];
    });
    const ids = (pick: (e: (typeof events)[number]["e"]) => string | null) => [...new Set(events.map((x) => pick(x.e)).filter((id): id is string => !!id))];
    const partners = ids((e) => (e.tripId ? null : e.customerId));
    const [trips, consignments, partnerNames] = await Promise.all([
      tripRepository.findMany(companyId, ids((e) => e.tripId)),
      consignmentRepository.findMany(companyId, ids((e) => (e.tripId ? null : e.consignmentId))),
      // Without the Customer Database the price change is still told, only not whose.
      partners.length ? haulierNames(partners).catch(() => new Map<string, string>()) : new Map<string, string>(),
    ]);
    return events.map(({ e, before, after }): PriceChange => {
      const trip = trips.find((t) => t.id === e.tripId);
      return {
        eventId: e.id,
        at: e.at,
        byName: e.byName,
        ref: trip?.ref ?? consignments.find((c) => c.id === e.consignmentId)?.ref ?? "",
        haulierName: trip?.haulierName ?? partnerNames.get(e.customerId ?? "") ?? "",
        reason: e.payload.reason ?? "",
        before,
        after,
        href: e.tripId ? `/trucking/trips/${e.tripId}` : `/trucking/consignments/${e.consignmentId}`,
      };
    });
  }

  /**
   * Shipments → Managers → Money (D19): what the haulier invoices of these jobs ask of a manager; a job with nothing is
   * left out. `holidaysRead` false: the company's holidays could not be read, so what waits for approval and how urgent
   * it is were worked out on weekends and public holidays only - Shipments names that, as the Money tab here does.
   */
  async forJobs(companyId: string, userId: string, shipmentIds: readonly string[], now = new Date()): Promise<{ jobs: JobHaulierInvoices[]; holidaysRead: boolean }> {
    const ids = [...new Set(shipmentIds.map((id) => id.trim().toLowerCase()))].filter(isUuid);
    const today = businessDay(now);
    const byJob = await haulierInvoiceService.unsettledOfJobs(companyId, ids);
    if (!byJob.size) return { jobs: [], holidaysRead: true };
    const notKnown: string[] = [];
    const days: MoneyDays = { today, holidays: (await part(NOT_READ.holidays, notKnown, () => holidaysAround(companyId, today, userId))) ?? [] };
    return { jobs: [...byJob].flatMap(([shipmentId, invoices]) => jobInvoices(shipmentId, invoices, days) ?? []), holidaysRead: !notKnown.length };
  }
}

/** Every charged exception, one with no amount counted too. */
const figureAll = (items: readonly MoneyItem[]) => ({ ...figureOf(items.flatMap((i) => (i.row.amount ? [i.row.amount] : []))), count: items.length });

export const truckingManagersMoneyService = new TruckingManagersMoneyService();
