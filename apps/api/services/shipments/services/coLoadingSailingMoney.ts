// The Co-Loading sailings' service, its second part: their money - earnings, box costs, the figures by sailing and by month.
// Used through coLoadingSailing.service.

import { APIError } from "encore.dev/api";
import { isUuid } from "../../../lib/uuid";
import type { BoxCostChange, SailingEarnings, SailingProfit, ServiceTrend } from "../interfaces/interfaces";
import { boxCostLeftOutRefusal, boxCostReasonRefusal, boxCostsOf, checkBoxCosts, type BoxCostLineInput, type BoxCostStored } from "../lib/coLoadingBoxCosts";
import { changedMeanwhileWords } from "../lib/coLoadingMeanwhile";
import { BoxCostsChangedMeanwhile, coLoadingBoxCostRepository as boxCostRepo } from "../repositories/coLoadingBoxCost.repository";
import { sailingEarnings, profitAtInvoiced, sailingProfit } from "../lib/coLoadingEarnings";
// What of a box is invoiced, and which month it is accrued in (Test Council S2-01, S2-03, S2-05, S2-Q1): the money methods' own imports.
import { boxBooked, masterJobOfSailing, ownLinesOf, sameAmounts } from "../lib/coLoadingBooked";
import { accrualDayIn, accrualWindow, dayAfter, daySetToLeave, EARLIER_READ_LIMIT, lookBackFrom, MONTH_READ_LIMIT, notDepartedDayIn, type AccrualSailing } from "../lib/coLoadingAccruals";
// A manager's "All invoices are in" of a box cost (Review 2 money M2): the money methods' own imports too.
import { invoicedSent, invoicesInRefusal, isBoxCostKind } from "../lib/coLoadingInvoicesIn";
import { unconfirmedCosts } from "../lib/coLoadingBoxCosts";
import type { BoxCostBooking } from "../interfaces/interfaces";
import { declaredRows } from "../lib/boxUtilization";
import { serviceTrend, trendSailings, withFloor } from "../lib/coLoadingServiceMoney";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { stageHasLeft } from "../lib/coLoadingSailing";
import { userNameOf } from "../lib/userName";
import { coLoadingSailingRepository as repo, type LinkedCargo } from "../repositories/coLoadingSailing.repository";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { coLoadingServiceService } from "./coLoadingService.service";
import { arrivalOf } from "../lib/coLoadingSettings";
import { serviceFillers, withOwnerAndCall, type ServiceFillers } from "../lib/coLoadingFillers";
import { coLoadingFillerCallRepository as fillerCallRepo } from "../repositories/coLoadingFillerCall.repository";
import { userNamesOf } from "../lib/userName";
import { coLoadingLogRepository } from "../repositories/coLoadingLog.repository";
import { shipmentCustomerNoticeRepository } from "../repositories/shipmentCustomerNotice.repository";
import { rolledRows, sailedRows } from "../lib/coLoadingNotices";
import { fillerSailings } from "../lib/coLoadingServicePage";
import { monthSailings, serviceMonths, type ServiceMonths } from "../lib/coLoadingMonths";
import { accrualDays, monthAccruals, type MonthAccruals } from "../lib/coLoadingAccruals";
import { SERVICE_DEFAULT, fillOf, inBoxOf, masterJobLinesOf, masterJobsOfSailingsFor, mastersOf, moneyOf, ratesOfDays, ratesOn, rememberLapsed, storedCost, tellingOfBox, ticksOf, today } from "./coLoadingSailingShared";
import { CoLoadingSailingReads } from "./coLoadingSailingReads";

/** The money of a company's sailings. */
export class CoLoadingSailingMoney extends CoLoadingSailingReads {
  /**
   * The sailing's earnings: its shipments' selling, inland delivery and other costs from their Costs
   * Breakdown (Invoicing), beside each shipment's W/M (lib/coLoadingEarnings). For managers: the
   * controller lets only them ask. Money that cannot be read is said to be not known.
   */
  async earnings(id: string, companyId: string): Promise<SailingEarnings> {
    // The stored sailing: its Master Job is read with it (Test Council S2-01).
    const sailing = isUuid(id) ? await repo.get(id, companyId) : null;
    if (!sailing) throw APIError.notFound("Sailing not found");
    const service = await coLoadingServiceService.get(sailing.serviceId, companyId);
    const linked = await repo.boxShipments(sailing.id, companyId);
    const box = fillOf(sailing, service, await coLoadingServiceService.planningVolumePct(companyId), linked);
    // The managers' "All invoices are in" are read before the invoices, so a tick is never judged by older ones than it was ticked with.
    const [records, ticks] = await Promise.all([boxCostRepo.list(sailing.id, companyId), boxCostRepo.invoicesInOf([sailing.id], companyId)]);
    const stored = records.map(storedCost);
    const counted = linked.filter((s) => s.status !== CANCELLED_STATUS);
    const telling = tellingOfBox(counted);
    // The Master Job its box is read from: never another sailing's, nor one some of its shipments are not on (Review money minor 1).
    const boxMasterJob = masterJobOfSailing(sailing, telling, await masterJobsOfSailingsFor([{ masterJobId: sailing.masterJobId, counted: telling }], companyId));
    const [money, masterJobs] = await Promise.all([
      // Its shipments' own box lines sorted by the service's direction, as the Master Job's are (Review money minor 15).
      moneyOf(linked, () => service.direction),
      masterJobLinesOf([{ sailingId: sailing.id, masterJobId: boxMasterJob.id, leftOut: boxMasterJob.leftOut, direction: service.direction, mode: service.mode }]),
    ]);
    const own = ownLinesOf(inBoxOf(counted), money);
    const masterJob = masterJobs ? (masterJobs.get(sailing.id) ?? null) : null;
    // The rates are asked for only once a cost is set, or a line of the box is in another currency: that is then valued
    // and judged here as on the month-end list (CO31-2510).
    const foreign = [...(masterJob?.lines ?? []), ...(own ?? [])].some((l) => l.currency !== "CZK");
    const day = foreign || stored.some((s) => s.amount !== null) ? await ratesOn(sailing.departureDate) : null;
    const boxCosts = boxCostsOf(sailing.containerCount, stored, day, sailing.departureDate);
    const earnings = sailingEarnings(declaredRows(box), money, mastersOf(linked), boxCosts, box.fullPct);
    // What of the box is invoiced beside its estimate, by the rule of the month-end list (Test Council S2-03).
    const booked = boxBooked(boxCosts, masterJob, own, day, ticksOf(ticks, sailing.id));
    await rememberLapsed(ticks, [{ sailingId: sailing.id, booked }], companyId);
    // The costs that are the service's defaults still (Owl Council 2, F9), each by itself (Test Council S2-05).
    const unconfirmedLines = unconfirmedCosts(records, sailing.containerCount);
    const unconfirmedContainers = [...new Set(unconfirmedLines.map((l) => l.containerNo))];
    // The service's minimum earning per W/M marks the rows below it (Council Outlay 14, B4).
    const atInvoiced = profitAtInvoiced({ ...earnings, booked });
    return { ...withFloor(earnings, (await coLoadingServiceService.money(sailing.serviceId, companyId)).minEarningPerWm), unconfirmedContainers, unconfirmedLines, booked, ...(atInvoiced ? { atInvoiced } : {}) };
  }

  /**
   * The profit of each of a service's sailings, for the list of sailings (D19). For managers: the
   * controller lets only them ask. Worked out as each sailing's Earnings tab does, but read
   * together (Council Review 7, K16): the cargo and the box costs of all sailings in one read each,
   * the shipments' money in one call per 500 shipments, and the rates once per departure date among
   * the sailings with a box cost, four dates at a time. The rates reads grow with those dates, about
   * one per sailing that has costs: the four at a time keep them from taking every connection of
   * the rates service.
   */
  async profits(serviceId: string, companyId: string, left?: number): Promise<SailingProfit[]> {
    const { service, rows } = await this.ofPage(serviceId, companyId, left);
    const [read, { minEarningPerWm }] = await Promise.all([this.earningsOf(rows, [service], companyId), coLoadingServiceService.money(serviceId, companyId)]);
    return read.map(({ row, earnings }) => sailingProfit(row.id, withFloor(earnings, minEarningPerWm)));
  }

  /**
   * Who fills the service's box, and who is missing (Owl Council 2, S12): its customers by W/M over
   * its last eight sailings that left - a box that most likely never sailed takes no place among them -
   * and those not seen for four weeks who have nothing on a sailing still to come either. No money: for everyone.
   */
  async fillers(serviceId: string, companyId: string): Promise<ServiceFillers> {
    const service = await coLoadingServiceService.get(serviceId, companyId);
    // Those still to come too: a customer booked on one is not missing.
    const all = await repo.listByService(serviceId, companyId);
    const counted = await this.maybeBlank(all, companyId);
    const rows = fillerSailings(all, today(), (r) => counted.get(r.id) ?? 0);
    const [cargo, planningPct, waiting] = await Promise.all([repo.boxShipmentsOf(rows.map((r) => r.id), companyId), coLoadingServiceService.planningVolumePct(companyId), repo.waitingCustomersOf(service.serviceName, companyId)]);
    const shipments = [...cargo.values()].flat();
    const customerOf = new Map(shipments.map((s) => [s.id, s.customerId]));
    const { names, companies, owners } = await this.namesNow([...customerOf.values()], shipments.flatMap((s) => (s.customerId ? [] : [s.customer])), companyId);
    const fillers = serviceFillers(
      rows.map((r) => ({ departureDate: r.departureDate, cutoffDate: r.cutoffDate, createdAt: r.createdAt, stage: r.stage, rows: declaredRows(fillOf(r, service, planningPct, cargo.get(r.id) ?? [])).map((row) => ({ ...row, customerId: customerOf.get(row.shipmentId) ?? null })) })),
      today(),
      names,
      companies,
      waiting,
    );
    // A company only a name typed by hand led to was not asked for by its id: who looks after it is read now.
    const [calls, more] = await Promise.all([fillerCallRepo.latestOf(serviceId, companyId), this.namesNow(fillers.customers.flatMap((c) => (c.customerId && !owners.has(c.customerId) ? [c.customerId] : [])), [], companyId)]);
    const ownerNames = await userNamesOf(fillers.customers.map((c) => owners.get(c.customerId ?? "")?.userId ?? more.owners.get(c.customerId ?? "")?.userId));
    const ownerOf = (customerId: string) => {
      const owner = owners.get(customerId) ?? more.owners.get(customerId);
      return (owner?.userId && ownerNames.get(owner.userId)) || owner?.email || "";
    };
    return withOwnerAndCall(fillers, ownerOf, calls);
  }

  /** The counted shipments of the sailings that may never have sailed: left by their date, not by their stage. A count, no money. */
  private async maybeBlank(all: readonly CoLoadingSailingRecord[], companyId: string): Promise<Map<string, number>> {
    const day = today();
    const ids = all.filter((r) => !stageHasLeft(r.stage) && r.departureDate !== null && r.departureDate < day).map((r) => r.id);
    return ids.length > 0 ? repo.countedShipmentsOf(ids, companyId, CANCELLED_STATUS) : new Map<string, number>();
  }

  /**
   * The service's trend (Council Outlay 14, B5): its last sailings that have left, with how full
   * each was, what it made and whether it covered its box. Live figures, worked out as the list of
   * sailings works out its profits - for those sailings only, chosen first (lib/coLoadingServiceMoney
   * trendSailings). For managers: the controller lets only them ask.
   */
  async trend(serviceId: string, companyId: string): Promise<ServiceTrend> {
    const service = await coLoadingServiceService.get(serviceId, companyId);
    const day = today();
    const all = await repo.listByService(serviceId, companyId);
    // Review money minor 6: a box that most likely never sailed is left out BEFORE the last eight are picked, so eight
    // show when eight sailed. Only a sailing left by its date and not by its stage can be one: its counted shipments
    // are counted first - a count, no money.
    const counted = await this.maybeBlank(all, companyId);
    const picked = trendSailings(all, day, (r) => counted.get(r.id) ?? 0);
    // With what is invoiced of each box: a sailing whose box costs are all invoiced counts at its invoices (Council Outlay 19, F4).
    const chosen = await this.earningsOf(picked.chosen, [service], companyId, { booked: true });
    return serviceTrend(
      chosen.map(({ row, fullPct, earnings }) => ({ sailingId: row.id, name: [row.vessel, row.voyage].filter(Boolean).join(" "), departureDate: row.departureDate, cutoffDate: row.cutoffDate, stage: row.stage, createdAt: row.createdAt, fullPct, earnings })),
      day,
      picked.notSailed,
    );
  }

  /**
   * The service month by month (Owl Council 2, M4): boxes sailed, average fill, profit per box,
   * shipments rolled, customers told - over the last twelve months, for the sailings that have left.
   * Live figures, worked out as the trend works them out, for those sailings only (chosen first). For
   * managers: the controller lets only them ask.
   */
  async months(serviceId: string, companyId: string): Promise<ServiceMonths> {
    const service = await coLoadingServiceService.get(serviceId, companyId);
    const day = today();
    const all = await repo.listByService(serviceId, companyId);
    const chosen = monthSailings(all, day);
    // Whether "eight have left" is judged on every sailing, so a box that most likely never sailed is left out of that
    // count wherever it lies, as it is out of the months shown: only a sailing left by its date and not by its stage can
    // be one, and its counted shipments are counted - a count, no money (as the trend does).
    const maybeBlank = new Set(all.filter((r) => !stageHasLeft(r.stage) && r.departureDate !== null && r.departureDate < day).map((r) => r.id));
    const [withMoney, told, counted] = await Promise.all([
      this.earningsOf(chosen, [service], companyId, { booked: true }),
      this.toldOf(chosen, companyId),
      maybeBlank.size > 0 ? repo.countedShipmentsOf([...maybeBlank], companyId, CANCELLED_STATUS) : Promise.resolve(new Map<string, number>()),
    ]);
    return serviceMonths(
      withMoney.map(({ row, fullPct, earnings }) => ({
        sailingId: row.id,
        departureDate: row.departureDate,
        stage: row.stage,
        containers: row.containerCount,
        fullPct,
        earnings,
        ...(told.get(row.id) ?? { sailed: 0, sailedTold: 0, rolled: 0, rolledTold: 0 }),
      })),
      all.map((r) => ({ stage: r.stage, departureDate: r.departureDate, ...(maybeBlank.has(r.id) ? { countedShipments: counted.get(r.id) ?? 0 } : {}) })),
      day,
    );
  }

  /** Of each of these sailings: its shipments that sailed and those rolled on from it, and how many of their customers were told - as its "Customers to tell" reads it. */
  private async toldOf(sailings: readonly CoLoadingSailingRecord[], companyId: string): Promise<Map<string, { sailed: number; sailedTold: number; rolled: number; rolledTold: number }>> {
    const out = new Map<string, { sailed: number; sailedTold: number; rolled: number; rolledTold: number }>();
    if (sailings.length === 0) return out;
    const links = await coLoadingLogRepository.noticeLinksOf(sailings.map((s) => s.id), companyId);
    const ids = [...new Set(links.map((l) => l.shipmentId))];
    const told = async (kind: string) => (await shipmentCustomerNoticeRepository.ofKind(ids, kind, companyId)).map((n) => ({ shipmentId: n.shipmentId, toldAt: n.createdAt, toldByName: "", channel: n.channel }));
    const [sailedNotices, rolledNotices] = await Promise.all([told("sailed"), told("rolled")]);
    for (const s of sailings) {
      const own = links.filter((l) => l.sailingId === s.id).map((l) => ({ ...l, movedTo: "" }));
      // Nobody is told a sailing has sailed before it is set to Departed: its "sailed" list opens with that stage, as its own list does.
      const sailed = stageHasLeft(s.stage) ? sailedRows(own, sailedNotices, CANCELLED_STATUS) : [];
      const rolled = rolledRows(own, rolledNotices, CANCELLED_STATUS);
      out.set(s.id, { sailed: sailed.length, sailedTold: sailed.filter((r) => r.told).length, rolled: rolled.length, rolledTold: rolled.filter((r) => r.told).length });
    }
    return out;
  }

  /**
   * The month-end accrual list (Owl Council 2, F10): the company's sailings of every service - a
   * closed one's too - whose box's tax date is in the month (Test Council S2-Q1: an import box by its
   * arrival, an export box by its departure), with what of each box is still to accrue, cost by cost
   * and in each currency (lib/coLoadingAccruals). The departures around the month are read, and each
   * box's day is worked out from its shipments' dates and its service's transit days before any money
   * is read; so are the sailings that left with no departure date (Review money minor 8), dated by the
   * day they were set to Departed or their cut-off where their shipments carry no date, and listed in
   * the running month only where nothing dates them (Review 2 money M3). The running month is read to
   * today. Besides (Review money M3, the owner's "yes"): the boxes of earlier months still open, as
   * they stand today, looked back LOOK_BACK_MONTHS - their departures read newest first, at most
   * EARLIER_READ_LIMIT, the older ones counted - and their money read with the month's in one batch.
   * And, only to be looked at in the month asked for (CO31-2322): the sailings with box costs that have
   * no departure date and were never set to Departed, whose shipments carry a date in it.
   * For managers: the controller lets only them ask.
   */
  async accruals(month: string, companyId: string): Promise<MonthAccruals> {
    const day = today();
    const days = accrualDays(month, day);
    if ("error" in days) throw APIError.invalidArgument(days.error);
    const window = accrualWindow(days);
    // Review money minor 8: the sailings that left with no departure date too - set to Departed before "Departed" asked
    // for the day - which no window of departures holds: by their shipments' dates, else the day they were set to Departed
    // (their record of changes) or their cut-off (Review 2 money M3), and only with none of these in the running month.
    // Review money M3: the earlier departures a box still open may be among, back to the look-back day, the newest first.
    const back = lookBackFrom(month);
    const [dated, undated, notDeparted, services, before] = await Promise.all([
      repo.departedBetween(companyId, window.from, window.to),
      repo.leftWithoutDate(companyId),
      repo.notDepartedWithDates(companyId, days.from, days.to, CANCELLED_STATUS),
      coLoadingServiceService.list(companyId, "manager"),
      window.from > back ? repo.departedBefore(companyId, back, window.from, EARLIER_READ_LIMIT) : Promise.resolve([]),
    ]);
    // A read cut at its limit looks back only to its oldest departure: those of that day are left with the older ones,
    // counted - never a part of a day.
    const cut = before.length >= EARLIER_READ_LIMIT ? before[before.length - 1]!.departureDate! : null;
    const earlierRead = cut ? before.filter((r) => r.departureDate !== cut) : before;
    const lookedBackTo = cut ? dayAfter(cut) : back;
    const candidates = [...dated, ...earlierRead, ...undated, ...notDeparted];
    const [cargo, stageChanges] = await Promise.all([repo.boxShipmentsOf(candidates.map((r) => r.id), companyId), repo.stageChangesOf(undated.map((r) => r.id), companyId)]);
    const setToLeave = (sailingId: string) => daySetToLeave(stageChanges.filter((c) => c.sailingId === sailingId));
    // Each box dated once: in the month, or before it and on or after the day looked back to (Review money M3). One read
    // here but dated before that day - a sailing with no departure date, an export whose shipments left before it - is
    // counted with the older ones.
    let olderRead = 0;
    const chosen = new Map(
      candidates.flatMap((row) => {
        const service = services.find((s) => s.id === row.serviceId);
        if (!service) return [];
        // A Short-shipped shipment has its own dates: they never move the box to another month.
        const counted = tellingOfBox((cargo.get(row.id) ?? []).filter((s) => s.status !== CANCELLED_STATUS));
        // Not said to have left: on the list of the month its shipments' dates give only, never carried to a later one.
        if (!row.departureDate && !stageHasLeft(row.stage)) {
          const look = notDepartedDayIn(days, service.direction, counted, day);
          return look ? [[row.id, { row, on: look, service, earlier: false }] as const] : [];
        }
        const on = accrualDayIn(month, { from: "0000-01-01", to: days.to }, service.direction, row, counted, arrivalOf(row.departureDate, service).etaPort, day, row.departureDate ? null : setToLeave(row.id));
        if (!on) return [];
        if (on.date < lookedBackTo) {
          olderRead++;
          return [];
        }
        return [[row.id, { row, on, service, earlier: on.date < days.from }] as const];
      }),
    );
    const [withMoney, olderDated] = await Promise.all([
      this.earningsOf([...chosen.values()].map((c) => c.row), services, companyId, { booked: true, cargo }),
      repo.countDepartedBefore(companyId, lookedBackTo),
    ]);
    const sailingsOf = (earlier: boolean): AccrualSailing[] =>
      withMoney.flatMap(({ row, earnings }) => {
        const { on, service, earlier: isEarlier } = chosen.get(row.id)!;
        if (isEarlier !== earlier) return [];
        return [{
          sailingId: row.id,
          serviceId: row.serviceId,
          serviceName: service.name,
          name: [row.vessel, row.voyage].filter(Boolean).join(" "),
          departureDate: row.departureDate,
          stage: row.stage,
          containers: row.containerCount,
          direction: service.direction,
          day: on,
          earnings,
        }];
      });
    const list = monthAccruals(month, days, sailingsOf(false), { from: lookedBackTo, sailings: sailingsOf(true), olderNotLookedAt: olderDated + olderRead });
    // A read cut at its limit is said on the list, as boxes may be missing from it (CO31-2420).
    return [dated, undated, notDeparted].some((read) => read.length >= MONTH_READ_LIMIT) ? { ...list, notAllRead: true } : list;
  }

  /**
   * These sailings with their earnings, read together (see `profits`); `services` holds the service of
   * each. With `booked` (the month-end list, Test Council S2-01; the trend and the months, Council Outlay 19, F4), what of each box is invoiced too: its
   * Master Job's lines in one more call, and the rates of every departure day - an invoice in another
   * currency is valued at them though no box cost is set. `cargo`: the boxes' shipments, read already.
   */
  private async earningsOf(
    rows: readonly CoLoadingSailingRecord[],
    services: readonly { id: string; mode: string; inlandWeightKg: number | null; direction: string }[],
    companyId: string,
    more: { booked?: boolean; cargo?: ReadonlyMap<string, LinkedCargo[]> } = {},
  ): Promise<{ row: CoLoadingSailingRecord; fullPct: number | null; earnings: SailingEarnings }[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [cargo, planningPct, costs] = await Promise.all([more.cargo ?? repo.boxShipmentsOf(ids, companyId), coLoadingServiceService.planningVolumePct(companyId), boxCostRepo.listOf(ids, companyId)]);
    const costsOf = new Map<string, BoxCostStored[]>();
    for (const c of costs) costsOf.set(c.sailingId, [...(costsOf.get(c.sailingId) ?? []), storedCost(c)]);
    const serviceOf = (r: CoLoadingSailingRecord) => services.find((s) => s.id === r.serviceId);
    const linkedOf = (r: CoLoadingSailingRecord) => cargo.get(r.id) ?? [];
    const countedOf = (r: CoLoadingSailingRecord) => linkedOf(r).filter((s) => s.status !== CANCELLED_STATUS);
    // Each shipment's own box lines sorted by its sailing's service's direction, as the Master Job's are (Review money minor 15).
    const boxDirections = new Map(rows.flatMap((r) => linkedOf(r).map((s) => [s.id, serviceOf(r)?.direction] as const)));
    // The Master Job each box is read from: never another sailing's, nor one some of its shipments are not on (Review money minor 1).
    const ofSailings = more.booked ? await masterJobsOfSailingsFor(rows.map((r) => ({ masterJobId: r.masterJobId, counted: tellingOfBox(countedOf(r)) })), companyId) : new Set<string>();
    // The managers' "All invoices are in" of the boxes' costs, in one read (Review 2 money M2) - before their invoices are.
    const ticks = more.booked ? await boxCostRepo.invoicesInOf(ids, companyId) : [];
    const [money, masterJobs] = await Promise.all([
      moneyOf(rows.flatMap(linkedOf), (s) => boxDirections.get(s.id)),
      more.booked
        ? masterJobLinesOf(
            rows.map((r) => {
              const boxMasterJob = masterJobOfSailing(r, tellingOfBox(countedOf(r)), ofSailings);
              return { sailingId: r.id, masterJobId: boxMasterJob.id, leftOut: boxMasterJob.leftOut, direction: serviceOf(r)?.direction ?? "", mode: serviceOf(r)?.mode ?? "" };
            }),
          )
        : Promise.resolve(null),
    ]);
    // One read of the rates per departure date among the sailings that have a cost set ("" = no date: the latest rates).
    const days = await ratesOfDays([...new Set(rows.filter((r) => more.booked || costsOf.get(r.id)?.some((c) => c.amount !== null)).map((r) => r.departureDate ?? ""))]);
    const read = rows.flatMap((r) => {
      const service = serviceOf(r);
      if (!service) return [];
      const linked = linkedOf(r);
      const box = fillOf(r, service, planningPct, linked);
      const day = days.get(r.departureDate ?? "") ?? null;
      const boxCosts = boxCostsOf(r.containerCount, costsOf.get(r.id) ?? [], day, r.departureDate);
      const earnings = sailingEarnings(declaredRows(box), money, mastersOf(linked), boxCosts, box.fullPct);
      if (!more.booked) return [{ row: r, fullPct: box.fullPct, earnings }];
      const booked = boxBooked(boxCosts, masterJobs ? (masterJobs.get(r.id) ?? null) : null, ownLinesOf(inBoxOf(countedOf(r)), money), day, ticksOf(ticks, r.id));
      const atInvoiced = profitAtInvoiced({ ...earnings, booked });
      // Its costs nobody confirmed on the sailing, which the month-end list says as Earnings does (CO31-0458).
      const unconfirmedLines = unconfirmedCosts(costs.filter((c) => c.sailingId === r.id), r.containerCount);
      return [{ row: r, fullPct: box.fullPct, earnings: { ...earnings, unconfirmedLines, booked, ...(atInvoiced ? { atInvoiced } : {}) } }];
    });
    await rememberLapsed(ticks, read.flatMap((s) => ("booked" in s.earnings && s.earnings.booked ? [{ sailingId: s.row.id, booked: s.earnings.booked }] : [])), companyId);
    return read;
  }

  /**
   * Sets one container's Origin Costs, Ocean Freight and Destination Costs. For managers and admins
   * (the controller); allowed on a closed service too, to correct them (D17). Every changed line is
   * recorded with who changed it and the old and new figure (D16). With `confirm` ("Confirm as they
   * are", Test Council S2-05), a service's default sent unchanged is confirmed: written with the
   * person's name, and recorded as confirmed. Once the sailing has left, a figure is changed only with
   * a `reason`, kept in the record - judged on its stage under the lock (owner's decision, 29 Dec 2026).
   */
  async saveBoxCosts(id: string, containerNo: number, lines: BoxCostLineInput[], expected: BoxCostLineInput[] | null, actor: { userID: string; companyID: string }, confirm = false, reason = ""): Promise<void> {
    const sailing = await this.get(id, actor.companyID);
    const checked = checkBoxCosts(containerNo, sailing.containerCount, lines);
    if ("error" in checked) throw APIError.invalidArgument(checked.error);
    try {
      await boxCostRepo.save(sailing.id, actor.companyID, containerNo, checked.lines, expected, { id: actor.userID, name: await userNameOf(actor.userID) }, confirm, reason.trim(), (stage, changed) => {
        const refusal = boxCostLeftOutRefusal(lines, changed) ?? boxCostReasonRefusal(stageHasLeft(stage), changed, reason.trim());
        if (refusal) throw APIError.failedPrecondition(refusal);
      });
    } catch (err) {
      // Somebody else saved this container's costs since the dialog read them (K12): nothing is overwritten unseen.
      if (err instanceof BoxCostsChangedMeanwhile)
        throw APIError.failedPrecondition(changedMeanwhileWords("These costs were", err.by));
      throw err;
    }
  }

  /**
   * A manager ticks "All invoices are in" of one box cost of the sailing (`confirmed`), or takes it back
   * (Review 2 money M2, the owner's answer "Yes, add the tick"). For managers (the controller). The cost
   * is read as Earnings reads it - before the sailing's lock, as no other service is asked under a lock -
   * and `invoiced`, what its invoices came to as the person saw them, must be what they come to now:
   * else nothing is written and the person is asked to look again. The tick is offered only on a cost
   * with an invoice and something still to accrue, and taken back only where it is ticked
   * (lib/coLoadingInvoicesIn). Written under the sailing's lock with its record of changes. The cost's
   * new state is answered.
   */
  async setInvoicesIn(id: string, kind: string, confirmed: boolean, invoiced: { currency: string; amount: number }[], actor: { userID: string; companyID: string }): Promise<BoxCostBooking> {
    if (!isUuid(id)) throw APIError.notFound("Sailing not found");
    if (!isBoxCostKind(kind)) throw APIError.invalidArgument("Pick the box cost: Origin Costs, Ocean Freight or Destination Costs.");
    const sent = invoicedSent(invoiced);
    if ("error" in sent) throw APIError.invalidArgument(sent.error);
    const now = (await this.earnings(id, actor.companyID)).booked;
    const cost = now?.read ? now.costs.find((c) => c.kind === kind) : undefined;
    if (!cost) throw APIError.unavailable("What is invoiced for this box could not be read just now, so nothing was ticked. Try again in a moment.");
    if (!sameAmounts(cost.booked, sent.amounts)) throw APIError.aborted("The invoices of this cost changed meanwhile: look again");
    const refusal = invoicesInRefusal(cost, confirmed);
    if (refusal) throw APIError.failedPrecondition(refusal);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const written = await boxCostRepo.setInvoicesIn(id, actor.companyID, kind, confirmed ? sent.amounts : null, by, (live) => {
      // Under the lock: another manager may have ticked it, or taken it back, since it was read.
      if (!confirmed && !live) throw APIError.failedPrecondition(invoicesInRefusal({ ...cost, invoicesIn: undefined }, false)!);
      if (confirmed && live && live.lapsedAt === null && sameAmounts(live.invoiced, sent.amounts)) throw APIError.failedPrecondition(`"All invoices are in" was ticked meanwhile by ${live.confirmedByName || "someone else"}.`);
    });
    if (!written) throw APIError.notFound("Sailing not found");
    const after = (await this.earnings(id, actor.companyID)).booked;
    return after?.costs.find((c) => c.kind === kind) ?? cost;
  }

  /** The record of the box costs' changes, the last one first. Of a cancelled sailing too: what was set on it stays readable there. */
  async boxCostChanges(id: string, companyId: string): Promise<BoxCostChange[]> {
    const sailing = await repo.getKept(id, companyId);
    if (!sailing) throw APIError.notFound("Sailing not found");
    return (await boxCostRepo.changes(sailing.id, companyId)).map((c) => ({
      id: c.id,
      containerNo: c.containerNo,
      kind: c.kind as BoxCostChange["kind"],
      oldAmount: c.oldAmount === null ? null : Number(c.oldAmount),
      oldCurrency: c.oldCurrency,
      oldNote: c.oldNote,
      newAmount: c.newAmount === null ? null : Number(c.newAmount),
      newCurrency: c.newCurrency,
      newNote: c.newNote,
      ...(c.reason ? { reason: c.reason } : {}),
      ...(c.containerNo > 0 && c.changedById === null && c.changedByName === SERVICE_DEFAULT.name ? { serviceDefault: true } : {}),
      changedByName: c.changedByName,
      changedAt: c.changedAt.toISOString(),
    }));
  }

  /**
   * A manager checked the box costs against the departure date the screen showed (`departureDate`, null for none) and
   * left them as they are (owner's decision, 29 Dec 2026): kept in the record of changes, so Earnings stops saying the
   * date was moved after they were set. Refused when the date is another one by now. A closed service's too, as its box costs.
   */
  async costsChecked(id: string, departureDate: string | null, actor: { userID: string; companyID: string }): Promise<void> {
    const sailing = await this.get(id, actor.companyID);
    const done = await boxCostRepo.setChecked(sailing.id, actor.companyID, departureDate, { id: actor.userID, name: await userNameOf(actor.userID) });
    if (done === "gone") throw APIError.notFound("Sailing not found");
    if (done === "moved") throw APIError.failedPrecondition("The departure date was moved again meanwhile. Nothing was saved: check the box costs against the date shown now.");
  }

  /**
   * The profit of every sailing still to come, for the board (D8). For managers: the controller lets
   * only them ask. Worked out as each service's own list does (profits), for the coming sailings only
   * and all of them together: the sailings that have left are not read.
   */
  async boardProfits(companyId: string): Promise<SailingProfit[]> {
    const services = await coLoadingServiceService.list(companyId, "user");
    const coming = await repo.comingOfServices(services.map((s) => s.id), companyId, today(), true);
    const [read, minimums] = await Promise.all([this.earningsOf(coming, services, companyId), coLoadingServiceService.minimums(companyId)]);
    return read.map(({ row, earnings }) => sailingProfit(row.id, withFloor(earnings, minimums.get(row.serviceId) ?? null)));
  }
}
