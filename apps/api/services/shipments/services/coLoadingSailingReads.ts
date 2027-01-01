// The Co-Loading sailings' service, its first part: what is read of them without their money - the lists, a sailing's page, the
// board, its screening. Used through coLoadingSailing.service.

import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { isUuid } from "../../../lib/uuid";
import { hasEveryWord } from "../../../lib/mainSearch";
import type { BoxUtilization, CancelledSailing, CoLoadingBoard, CoLoadingSailingItem, CoLoadingServiceItem, RestComing, SailingPlanCargo, SailingRemovedShipment, SailingsForQuote, SailingToSell, SearchCoLoadingItem, ShipmentPartiesScreening, ShipmentSailing } from "../interfaces/interfaces";
import { coLoadingBoxCostRepository as boxCostRepo } from "../repositories/coLoadingBoxCost.repository";
import { boxFigures, boxFillOf, dangerousAboard } from "../lib/boxUtilization";
import { CANCELLED_ON_BOARD_DAYS, CANCELLED_SHOWN } from "../lib/coLoadingCancel";
import { restOf } from "../lib/coLoadingRest";
import { planCargoOf, sailingReference } from "../lib/coLoadingPlanCargo";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { rightNow } from "../lib/coLoadingClock";
import { quotedClosed } from "../lib/coLoadingQuoted";
import { cutoffPassed, sailingLate, stageHasLeft } from "../lib/coLoadingSailing";
import { oddInBox, stageOfferOf } from "../lib/coLoadingSailing";
import { coLoadingSailingRepository as repo } from "../repositories/coLoadingSailing.repository";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { coLoadingServiceService } from "./coLoadingService.service";
import { type NamedCompany } from "../lib/coLoadingFillers";
import { screeningNameKey } from "../../../lib/screening";
import { coLoadingLogRepository } from "../repositories/coLoadingLog.repository";
import { shipmentCustomerNoticeRepository } from "../repositories/shipmentCustomerNotice.repository";
import { customerLists, NOTICE_KINDS_READ, notToldCount, toConfirmCount } from "../lib/coLoadingNotices";
import { leftAsked, pageSailings } from "../lib/coLoadingServicePage";
import { sailingScreening, type SailingScreening, type ShipmentParties } from "../lib/coLoadingScreening";
import { lastScreeningsOf, type PartiesScreening } from "./coLoadingScreeningRead";
import { boxStripped, warehouseStatesOf } from "./coLoadingWarehouseFacts";
import { agentWaitingOf, checklistsOf, inHubOf } from "./coLoadingToday";
import { hubMark, hubState, toComeIn } from "../lib/coLoadingToday";
import { customsFactsOf } from "../lib/coLoadingCustoms";
import { missingDocumentTypes, SAFETY_PAPERWORK_TYPES } from "../lib/requiredDocuments";
import { shipmentAttachmentRepository } from "../repositories/shipmentAttachment.repository";
import { waitingInBoxes, waitingOn } from "./coLoadingWaiting";
import { coLoadingPartyScreeningService } from "./coLoadingPartyScreening.service";
import { NAMES_AT_ONCE, type Transit, boardMarks, fillOf, masterJobArrivalsOf, perContainerOf, sailingEtasOf, shortFill, toItem, toPutRightOf, today, todayMarks } from "./coLoadingSailingShared";

/** Two days in order, one that is not known last. */
const byDay = (a: string | null, b: string | null): number => (a ?? "9999").localeCompare(b ?? "9999");

/** What is read of a company's sailings, without money. */
export class CoLoadingSailingReads {
  /**
   * The service's sailings its page shows (Council Outlay 19, T1; lib/coLoadingServicePage), the last one made first - the
   * page orders them by departure; a closed service's too (it stays in the app). `left`: how many of those that are done.
   */
  async list(serviceId: string, companyId: string, left?: number): Promise<{ data: CoLoadingSailingItem[]; older: number }> {
    const { service, rows, older, waiting, toPutRight } = await this.ofPage(serviceId, companyId, left);
    // Each sailing with how full its box is, so every open box is seen on the one list.
    const [cargo, planningPct, arrivals] = await Promise.all([repo.boxShipmentsOf(rows.map((r) => r.id), companyId), coLoadingServiceService.planningVolumePct(companyId), masterJobArrivalsOf(rows, () => service, companyId)]);
    const boxes = new Map(rows.map((r) => [r.id, fillOf(r, service, planningPct, cargo.get(r.id) ?? [], waiting.get(r.id)?.inBox)]));
    // What is overdue, which container is over a limit of its own, whose party matched, what is not in the hub and who is not told, as the board says it (Council Outlay 19, K13, W5).
    const [telling, screening, inHub, perContainer, checklists] = await Promise.all([
      this.tellingOf(rows, companyId, [service]),
      this.screeningMarksOf(rows, companyId),
      inHubOf(rows.map((r) => ({ ...r, direction: service.direction, rows: boxes.get(r.id)!.rows }))),
      perContainerOf(rows.map((r) => ({ sailing: r, service, rows: boxes.get(r.id)!.rows })), planningPct, companyId),
      checklistsOf(rows.map((r) => ({ ...toItem(r, service), ...arrivals.get(r.id), direction: service.direction })), companyId),
    ]);
    const data = rows.map((r) => {
      const box = boxes.get(r.id)!;
      const agentBookings = waiting.get(r.id)?.toAnswer ?? 0;
      const parties = screening.get(r.id);
      return { ...toItem(r, service), direction: service.direction, ...arrivals.get(r.id), ...boardMarks(r.id, box, telling, toPutRight), ...(agentBookings > 0 ? { agentBookings } : {}), ...todayMarks(r.id, inHub, checklists), ...(parties ? { screening: parties } : {}), fill: shortFill(box, perContainer.get(r.id)) };
    });
    return { data, older };
  }

  /** The sailings a service's page shows, chosen before their cargo or money is read, with what waits on each. */
  protected async ofPage(serviceId: string, companyId: string, left?: number) {
    const service = await coLoadingServiceService.get(serviceId, companyId);
    const all = await repo.listByService(serviceId, companyId);
    const [waiting, toPutRight] = await Promise.all([waitingOn(all, companyId), toPutRightOf(all, companyId)]);
    const { shown, older } = pageSailings(all, service.direction, leftAsked(left), (id) => (waiting.get(id)?.toAnswer ?? 0) > 0 || (toPutRight?.get(id) ?? 0) > 0);
    return { service, rows: shown, older, waiting, toPutRight };
  }

  /** One sailing, for its own page (Box utilization, Linked shipments, Earnings). */
  async get(id: string, companyId: string): Promise<CoLoadingSailingItem> {
    const row = isUuid(id) ? await repo.get(id, companyId) : null;
    if (!row) throw APIError.notFound("Sailing not found");
    return toItem(row, await this.serviceOrNone(row.serviceId, companyId));
  }

  /**
   * How full the sailing's box is: the cargo of its linked shipments against what its container type
   * takes (lib/boxUtilization). Read by everyone, a closed service's sailing too. With it, where each
   * linked shipment's cargo stands in our own warehouse (Owl Council 2, T14), for the Warehouse column of
   * Linked shipments - read with the box, not by a second request of the page; left out when the
   * warehouse does not answer.
   */
  async utilization(id: string, companyId: string): Promise<BoxUtilization> {
    const sailing = isUuid(id) ? await repo.get(id, companyId) : null;
    if (!sailing) throw APIError.notFound("Sailing not found");
    const service = await coLoadingServiceService.get(sailing.serviceId, companyId);
    const [planningPct, linked, waiting] = await Promise.all([coLoadingServiceService.planningVolumePct(companyId), repo.boxShipments(sailing.id, companyId), waitingInBoxes([sailing], companyId)]);
    const box = fillOf(sailing, service, planningPct, linked, waiting.get(sailing.id));
    const [warehouse, papers, perContainer, restsComing] = await Promise.all([
      warehouseStatesOf(box.rows.map((r) => r.shipmentId)),
      this.papersOf(box.rows.map((r) => r.shipmentId), companyId),
      perContainerOf([{ sailing, service, rows: box.rows }], planningPct, companyId),
      this.restsComingOf(sailing.id, companyId),
    ]);
    const cargoOf = new Map(linked.map((s) => [s.id, s]));
    const stateOf = new Map(warehouse.states.map((w) => [w.shipmentId, w]));
    return {
      ...box,
      ...(perContainer.has(sailing.id) ? { perContainer: perContainer.get(sailing.id)! } : {}),
      ...(restsComing.length > 0 ? { restsComing } : {}),
      warehouseShown: warehouse.shown,
      tolerancePct: warehouse.tolerancePct,
      rows: box.rows.map((r) => {
        // Our own warehouse is where an export box is packed: an import one is packed abroad, so only the marks tell (Council Outlay 19, K6, W3).
        const mark = hubMark(r.loadState, service.direction === "export" ? hubState(stateOf.get(r.shipmentId)) : undefined);
        const missing = toComeIn(r) && mark.loadState === "booked" && (service.direction !== "export" || warehouse.shown);
        // Its customs facts, and the safety papers dangerous goods still lack (Council Outlay 19, C4, C5); neither while the files were not read.
        const files = papers?.get(r.shipmentId) ?? [];
        const rules = papers ? { customs: customsFactsOf(cargoOf.get(r.shipmentId)!, files), ...(r.dangerous ? { safetyPapersMissing: missingDocumentTypes(SAFETY_PAPERWORK_TYPES, files) } : {}) } : {};
        return { ...r, ...rules, ...(mark.fromWarehouse ? { loadState: mark.loadState, hubFromWarehouse: true as const } : {}), ...(warehouse.shown ? { warehouse: stateOf.get(r.shipmentId) ?? null } : {}), ...(missing ? { notInHub: true as const } : {}) };
      }),
    };
  }

  /** The rests of shipments on other sailings said to come on this one (Council Outlay 19, W4). */
  private async restsComingOf(sailingId: string, companyId: string): Promise<RestComing[]> {
    const said = await repo.restsSaidFor(sailingId, companyId);
    if (said.length === 0) return [];
    const cargo = await repo.cargoOfShipments(said.map((s) => s.shipmentId), companyId);
    return said.flatMap((s) => {
      const own = cargo.get(s.shipmentId);
      const rest = own ? restOf({ loadState: "loaded", loadedColli: s.loadedColli }, boxFigures(own).colli) : null;
      return rest ? [{ shipmentId: s.shipmentId, jobNumber: s.jobNumber, colli: rest.colli, fromSailingId: s.fromSailingId, from: [s.vessel, s.voyage].filter(Boolean).join(" ") }] : [];
    });
  }

  /** The types of the files on each of these shipments, with their customs review; null when they could not be read (logged): nothing is said of papers then. */
  private async papersOf(shipmentIds: string[], companyId: string): Promise<Map<string, { documentType: string; customsStatus: string }[]> | null> {
    try {
      const of = new Map<string, { documentType: string; customsStatus: string }[]>();
      for (const { shipmentId, ...file } of await shipmentAttachmentRepository.documentTypesByShipmentIds(shipmentIds, companyId)) of.set(shipmentId, [...(of.get(shipmentId) ?? []), file]);
      return of;
    } catch (err) {
      log.warn(err, "Co-Loading: the files on a box's shipments could not be read", { shipments: shipmentIds.length });
      return null;
    }
  }

  /**
   * The names these companies have now, by id, and the companies whose name, now or before a rename, reads as one of these
   * names typed by hand; none while the Customer Database cannot be read (logged) - the shipments' own names stand then.
   */
  protected async namesNow(customerIds: readonly (string | null)[], typedNames: readonly string[], companyId: string): Promise<{ names: Map<string, string>; companies: NamedCompany[]; owners: Map<string, { email: string; userId: string | null }> }> {
    const ids = [...new Set(customerIds.filter((id): id is string => !!id))];
    const keys = [...new Set(typedNames.map(screeningNameKey))].filter((key) => key !== "");
    const names = new Map<string, string>();
    const companies: NamedCompany[] = [];
    const owners = new Map<string, { email: string; userId: string | null }>();
    try {
      for (let i = 0; i < Math.max(ids.length, keys.length); i += NAMES_AT_ONCE) {
        const nameKeys = keys.slice(i, i + NAMES_AT_ONCE);
        const found = await customers._internalCustomerRefs({ customerIds: ids.slice(i, i + NAMES_AT_ONCE), ...(nameKeys.length > 0 ? { nameKeys } : {}) });
        for (const c of found.customers) {
          names.set(c.id, c.companyName);
          owners.set(c.id, { email: c.salesOwner ?? "", userId: c.salesOwnerUserId ?? null });
        }
        companies.push(...(found.named ?? []));
      }
    } catch (err) {
      log.warn(err, "Co-Loading: the customers' names now could not be read", { companyId, customers: ids.length });
    }
    return { names, companies, owners };
  }

  /**
   * The parties the sailing carries and how each stands in sanctions screening (Owl Council 2, C9):
   * each counted shipment's Customer, Shipper and Consignee, a name typed by hand with the screening
   * the desk recorded for it (Test Council S2-Q3). For everyone: no money. When the Customer Database
   * does not answer, its companies are not judged - `read` says so - and only the matches recorded
   * for typed names are known (S2-15).
   */
  async screening(id: string, companyId: string): Promise<SailingScreening> {
    const sailing = await this.get(id, companyId);
    const parties = await repo.partiesOf([sailing.id], companyId);
    // The service's handling agent is a party of every box of it (Council Outlay 19, C2).
    const agentId = (await this.serviceOrNone(sailing.serviceId, companyId))?.handlingAgentId ?? null;
    const known = await this.lastScreenings(parties, companyId, agentId ? [agentId] : []);
    // A typed name that reads as a Customer Database company that matched is a match too (Review money M2); a
    // clear after a hit counts only on the shipments it was recorded with (Review 2, R2-M1).
    const own = sailingScreening(parties, known?.byId ?? null, today(), CANCELLED_STATUS, known?.matchedByName, agentId ? { id: agentId, name: "The service's handling agent" } : null, known?.validDays);
    return known ? { ...own, validDays: known.validDays } : own;
  }

  /**
   * The screening marks of these sailings for the board, by sailing: how many parties are not
   * screened and how many matched, the screenings recorded for typed names counted as a company's
   * (Test Council S2-Q3). When the Customer Database could not be read, every sailing is marked
   * `read: false` - not "no marks" - with the matches known all the same, so a match is never
   * silently left off (Test Council S2-15). `read` is left out when it was read.
   */
  private async screeningMarksOf(sailings: readonly CoLoadingSailingRecord[], companyId: string): Promise<Map<string, { unscreened: number; hits: number; read?: false }>> {
    if (sailings.length === 0) return new Map();
    const parties = await repo.partiesOf(sailings.map((s) => s.id), companyId);
    // Each service's handling agent, a party of its boxes (Council Outlay 19, C2): one read a service.
    const agentOf = new Map<string, string | null>();
    for (const serviceId of new Set(sailings.map((s) => s.serviceId))) agentOf.set(serviceId, (await this.serviceOrNone(serviceId, companyId))?.handlingAgentId ?? null);
    const known = await this.lastScreenings(parties, companyId, [...agentOf.values()].filter((id): id is string => !!id));
    const last = known?.byId ?? null;
    const day = today();
    return new Map(
      sailings.map((s) => {
        const agentId = agentOf.get(s.serviceId) ?? null;
        const own = sailingScreening(parties.filter((p) => p.sailingId === s.id), last, day, CANCELLED_STATUS, known?.matchedByName, agentId ? { id: agentId, name: "The service's handling agent" } : null, known?.validDays);
        return [s.id, own.read ? { unscreened: own.unscreened, hits: own.hits } : { unscreened: 0, hits: own.hits, read: false as const }];
      }),
    );
  }

  /**
   * The last screening of every Customer Database company these shipments name, by id, and its
   * companies that matched whose name a party typed by hand on them reads as (Review money M2); null
   * when the Customer Database could not be read.
   */
  protected async lastScreenings(parties: readonly ShipmentParties[], companyId: string, also: readonly string[] = []): Promise<PartiesScreening | null> {
    // One read for the sailings and for the shipments Link shipments offers alike (Test Council S2-Q2).
    return lastScreeningsOf(parties, companyId, also);
  }

  /** The sailing's service, with its transit days; none when it cannot be read (the sailing shows no arrival then, and the read is logged). */
  protected async serviceOrNone(serviceId: string, companyId: string): Promise<CoLoadingServiceItem | null> {
    try {
      return await coLoadingServiceService.get(serviceId, companyId);
    } catch (err) {
      log.warn(err, "Co-Loading: the service's transit days could not be read; the sailing is answered with no arrival", { serviceId });
      return null;
    }
  }

  /**
   * One sailing for its page: with the containers that have box costs a person set, which decide who
   * may edit it (K13), and the marks the board gives it (boardMarks) - its customers still to tell and
   * its short-shipped cargo, worked out as the board works them out, so its header says what the board
   * says without counting again - and its service's direction, by which the board keeps an Arrived box
   * on the water. When the service cannot be read, the box's marks and the direction are left out, as
   * its arrival is. No money.
   */
  async page(id: string, companyId: string): Promise<CoLoadingSailingItem> {
    const row = await repo.getKept(id, companyId);
    if (!row) throw APIError.notFound("Sailing not found");
    if (row.cancelledAt) {
      // Cancelled (Council Outlay 19, K14): off the board, its page says so, with who is still to tell and what is to be put right.
      const [service, telling, toPutRight] = await Promise.all([this.serviceOrNone(row.serviceId, companyId), this.tellingOf([row], companyId), toPutRightOf([row], companyId)]);
      return { ...toItem(row, service), ...boardMarks(row.id, null, telling, toPutRight), ...(service ? { direction: service.direction } : {}) };
    }
    const [toPutRight, service, costedContainers, telling, cargo, planningPct] = await Promise.all([
      toPutRightOf([row], companyId),
      this.serviceOrNone(row.serviceId, companyId),
      boxCostRepo.costedContainers(row.id, companyId),
      this.tellingOf([row], companyId),
      repo.boxShipments(row.id, companyId),
      coLoadingServiceService.planningVolumePct(companyId),
    ]);
    const box = service ? fillOf(row, service, planningPct, cargo) : null;
    const arrival = await this.arrivalHeld(row, service, companyId);
    const [inHub, checklists] = service && box ? await Promise.all([inHubOf([{ ...row, direction: service.direction, rows: box.rows }]), checklistsOf([{ ...toItem(row, service), ...arrival, direction: service.direction }], companyId)]) : [null, null];
    const offered = stageOfferOf(row.stage, arrival?.masterJobArrival?.actualArrival ?? null, await this.strippedAtHub(row, service), today());
    return { ...toItem(row, service), costedContainers, ...arrival, ...(offered ? { stageOffered: offered } : {}), ...boardMarks(row.id, box, telling, toPutRight), ...todayMarks(row.id, inHub, checklists), ...(service ? { direction: service.direction } : {}) };
  }

  /** The arrival its Master Job holds, as the lists give it; none when it could not be read: the page then goes by the estimate. */
  private async arrivalHeld(row: CoLoadingSailingRecord, service: Transit, companyId: string): Promise<Pick<CoLoadingSailingItem, "masterJobArrival"> | undefined> {
    try {
      return (await masterJobArrivalsOf([row], () => service, companyId)).get(row.id);
    } catch (err) {
      log.warn(err, "Co-Loading: the arrival of a sailing's Master Job could not be read", { sailingId: row.id });
      return undefined;
    }
  }

  /** Whether our warehouse has stripped every container of an import box that has left: asked only then, and false when it does not answer. */
  private async strippedAtHub(row: CoLoadingSailingRecord, service: { direction: string } | null): Promise<boolean> {
    return !!row.masterJobId && service?.direction === "import" && (row.stage === "departed" || row.stage === "arrived") && (await boxStripped(row.masterJobId, row.containerCount));
  }

  /** The shipments taken off the sailing, the last one first, with who took each off and why. */
  async removed(id: string, companyId: string): Promise<SailingRemovedShipment[]> {
    const sailing = await repo.getKept(id, companyId);
    if (!sailing) throw APIError.notFound("Sailing not found");
    return (await repo.removedFrom(sailing.id, companyId)).map(({ movedToVessel, movedToVoyage, ...r }) => ({
      ...r,
      movedTo: [movedToVessel, movedToVoyage].filter(Boolean).join(" "),
      removedAt: (r.removedAt ?? r.linkedAt).toISOString(),
      linkedAt: r.linkedAt.toISOString(),
    }));
  }

  /**
   * The board of all services (Council Outlay 14, A6): every open service's sailings still to come
   * with how full each box is and the room left, and each service's shipments waiting for a box.
   * For everyone; no money. Read together: the services, their coming sailings, the cargo of all
   * those boxes in two reads, and the waiting shipments in one.
   */
  async board(companyId: string): Promise<CoLoadingBoard> {
    // Open services only, as users see them: a closed one takes nothing new.
    const services = await coLoadingServiceService.list(companyId, "user");
    const [coming, planningPct, waiting, slippedBefore] = await Promise.all([
      // With the ones whose date has passed and whose stage has not moved on: they stay on the board (Owl Council 2, L5),
      // those of the last 60 days; the older ones are counted (Test Council S1-09).
      repo.comingOfServices(services.map((s) => s.id), companyId, today(), true),
      coLoadingServiceService.planningVolumePct(companyId),
      repo.waitingByKind(companyId),
      repo.slippedBeforeOfServices(services.map((s) => s.id), companyId, today()),
    ]);
    // The boxes on the water (Owl Council 2, L6): left and not yet devanned, where most of an import box's work is.
    const water = await repo.onTheWaterOfServices(services.map((s) => s.id), companyId);
    const all = [...coming, ...water];
    const serviceOf = (c: CoLoadingSailingRecord) => services.find((s) => s.id === c.serviceId);
    const [toPutRight, cargo, telling, screening, arrivals, booked, agentWaiting, cancelledToTell] = await Promise.all([
      toPutRightOf(all, companyId),
      repo.boxShipmentsOf(all.map((c) => c.id), companyId),
      this.tellingOf(all, companyId, services),
      this.screeningMarksOf(all, companyId),
      masterJobArrivalsOf(all, serviceOf, companyId),
      waitingInBoxes(all, companyId),
      agentWaitingOf(companyId),
      this.cancelledToTell(services, companyId),
    ]);
    const checklists = await checklistsOf(all.map((c) => ({ ...toItem(c, serviceOf(c)), ...arrivals.get(c.id), direction: serviceOf(c)?.direction ?? "" })), companyId);
    const boxes = new Map(all.flatMap((c) => {
      const service = serviceOf(c);
      return service ? [[c.id, { service, box: fillOf(c, service, planningPct, cargo.get(c.id) ?? [], booked.get(c.id)) }] as const] : [];
    }));
    const [inHub, perContainer] = await Promise.all([
      inHubOf(all.flatMap((c) => {
        const own = boxes.get(c.id);
        return own ? [{ ...c, direction: own.service.direction, rows: own.box.rows }] : [];
      })),
      perContainerOf(all.flatMap((c) => {
        const own = boxes.get(c.id);
        return own ? [{ sailing: c, service: own.service, rows: own.box.rows }] : [];
      }), planningPct, companyId),
    ]);
    const row = (c: CoLoadingSailingRecord) => {
      const own = boxes.get(c.id);
      if (!own) return [];
      const { service, box } = own;
      return [
        {
          ...toItem(c, service),
          ...arrivals.get(c.id),
          serviceLabel: service.name,
          fill: shortFill(box, perContainer.get(c.id)),
          free: { cbm: box.volume?.free ?? null, kg: box.weight?.free ?? null },
          cancelled: box.notCounted,
          dangerous: box.rows.filter(dangerousAboard).length,
          ...boardMarks(c.id, box, telling, toPutRight),
          ...todayMarks(c.id, inHub, checklists),
          direction: service.direction,
          // Its parties not screened, and those that matched (Owl Council 2, C9); left out when the Customer Database did not answer.
          ...(screening ? { screening: screening.get(c.id) ?? { unscreened: 0, hits: 0 } } : {}),
        },
      ];
    };
    return {
      sailings: coming.flatMap(row),
      onTheWater: water.flatMap(row),
      services: services.map((s) => {
        // The waiting shipments' Service Names come trimmed and lower-cased as the service's page reads them (shipment.repository serviceNameKey).
        const own = s.serviceName.trim().toLowerCase();
        // Of its Service Name, and of the kind its box is for: a full load or an air job waits for no LCL box.
        const mine = own ? waiting.filter((w) => w.serviceName === own && !oddInBox(s.mode, w, s.direction)) : [];
        // Two open services of one lane count the same shipments twice (Test Council S1-13): the other one is named (coLoadingServiceService list).
        const sum = (of: (w: (typeof mine)[number]) => number) => mine.reduce((n, w) => n + Number(of(w) || 0), 0);
        return {
          id: s.id,
          name: s.name,
          frequency: s.frequency,
          waiting: sum((w) => w.shipments),
          // How much waits, as the box would count it (Council Outlay 19, K7).
          waitingCbm: Math.round(sum((w) => w.volumeCbm) * 100) / 100,
          waitingKg: Math.round(sum((w) => w.weightKg)),
          ...(s.sameLaneAs ? { sameLaneAs: s.sameLaneAs } : {}),
          direction: s.direction,
          coordinatorIds: s.coordinatorIds,
          ...(agentWaiting ? { agentWaiting: agentWaiting.get(s.id) ?? 0 } : {}),
        };
      }),
      slippedBefore,
      ...(cancelledToTell.length > 0 ? { cancelledToTell } : {}),
    };
  }

  /** Cancelled sailings as the lists name them, each with how many of its customers are still to tell and what is to be put right by hand on it. */
  async cancelledItems(rows: readonly CoLoadingSailingRecord[], companyId: string, services: readonly CoLoadingServiceItem[] = []): Promise<CancelledSailing[]> {
    const [telling, toPutRight] = await Promise.all([this.tellingOf(rows, companyId, services), toPutRightOf(rows, companyId)]);
    return rows.map((r) => ({
      id: r.id,
      serviceId: r.serviceId,
      name: [r.vessel, r.voyage].filter(Boolean).join(" "),
      cutoffDate: r.cutoffDate,
      departureDate: r.departureDate,
      cancelledAt: (r.cancelledAt ?? r.updatedAt).toISOString(),
      byName: r.cancelledByName,
      reason: r.cancelReason,
      ...(telling ? { notTold: telling.get(r.id)?.notTold ?? 0 } : {}),
      ...(toPutRight ? { toPutRight: toPutRight.get(r.id) ?? 0 } : {}),
    }));
  }

  /** The sailings cancelled in the last CANCELLED_ON_BOARD_DAYS with somebody still to tell or something to put right: they are off the board, that is not. */
  private async cancelledToTell(services: readonly CoLoadingServiceItem[], companyId: string): Promise<CancelledSailing[]> {
    const since = new Date(Date.now() - CANCELLED_ON_BOARD_DAYS * 86_400_000);
    const rows = await repo.cancelledOf(services.map((s) => s.id), companyId, CANCELLED_SHOWN, since);
    return rows.length === 0 ? [] : (await this.cancelledItems(rows, companyId, services)).filter((c) => (c.notTold ?? 0) > 0 || (c.toPutRight ?? 0) > 0);
  }

  /**
   * How many bookings of each are still to confirm (Council Outlay 19, S4), and how many customers of each of these sailings are still to tell (Owl Council 2, S2): of the
   * shipments rolled on from it, left behind by it or told dates that have moved and, once it has left, of those that sailed - worked out as each
   * sailing's own "Customers to tell" does, for all of them in a few reads. Null when it could not
   * be read: the board, and a sailing's own page, then show no such mark rather than a 0.
   */
  private async tellingOf(sailings: readonly CoLoadingSailingRecord[], companyId: string, services: readonly CoLoadingServiceItem[] = []): Promise<Map<string, { notTold: number; toConfirm: number }> | null> {
    if (sailings.length === 0) return new Map();
    try {
      const sailingIds = sailings.map((s) => s.id);
      // `services`: those the caller has read already.
      const unread = [...new Set(sailings.map((s) => s.serviceId))].filter((id) => !services.some((s) => s.id === id));
      const known = new Map([...services, ...(await Promise.all(unread.map((id) => this.serviceOrNone(id, companyId))))].flatMap((s) => (s ? [[s.id, s] as const] : [])));
      const [links, changes, etas] = await Promise.all([
        coLoadingLogRepository.noticeLinksOf(sailingIds, companyId),
        coLoadingLogRepository.departureChangesOf(sailingIds, companyId),
        sailingEtasOf(sailings, (r) => known.get(r.serviceId), companyId),
      ]);
      const now = rightNow();
      const notices = await shipmentCustomerNoticeRepository.ofKinds([...new Set(links.map((l) => l.shipmentId))], NOTICE_KINDS_READ, companyId);
      const told = notices.map((n) => ({ shipmentId: n.shipmentId, kind: n.kind, toldAt: n.createdAt, toldByName: "", channel: n.channel, etaPod: n.etaPod }));
      return new Map(
        sailings.map((s) => {
          const hasSailed = stageHasLeft(s.stage);
          const own = links.filter((l) => l.sailingId === s.id).map((l) => ({ ...l, movedTo: "" }));
          const lists = customerLists(own, told, { departureDate: s.departureDate, hasSailed, changes: changes.filter((c) => c.sailingId === s.id), eta: etas.get(s.id), cutoffPassed: cutoffPassed(s, now) }, CANCELLED_STATUS);
          return [s.id, { notTold: notToldCount(lists, hasSailed), toConfirm: toConfirmCount(lists) }];
        }),
      );
    } catch (err) {
      log.warn(err, "Co-Loading: the customers still to tell could not be counted; no such mark is shown", { sailings: sailings.length });
      return null;
    }
  }

  /**
   * The main search in Co-Loading: the services `role` sees and their sailings that have
   * every word typed - in a service's name, Service Name, route or note; in a sailing's vessel,
   * voyage, ports or HUB. Services first, then sailings, the newest first.
   */
  async searchMain(companyId: string, role: string, q: string, limit: number): Promise<{ items: SearchCoLoadingItem[]; total: number }> {
    const services = await coLoadingServiceService.list(companyId, role);
    const sailings = await repo.listOfServices(services.map((s) => s.id), companyId);
    const found: SearchCoLoadingItem[] = [
      ...services
        .filter((s) => hasEveryWord([s.name, s.serviceName, s.origin, s.destination, s.note], q))
        .map((s) => ({ kind: "service", id: s.id, serviceId: s.id, title: s.name, serviceLabel: "", serviceName: s.serviceName, pol: s.origin, pod: s.destination, cutoffDate: null, departureDate: null, closed: s.closedAt !== null })),
      ...sailings.flatMap((r) => {
        const service = services.find((s) => s.id === r.serviceId);
        if (!service || !hasEveryWord([r.vessel, r.voyage, r.pol, r.pod, r.hub, service.name], q)) return [];
        return [{ kind: "sailing", id: r.id, serviceId: r.serviceId, title: [r.vessel, r.voyage].filter(Boolean).join(" "), serviceLabel: service.name, serviceName: service.serviceName, pol: r.pol, pod: r.pod, cutoffDate: r.cutoffDate, departureDate: r.departureDate, closed: service.closedAt !== null }];
      }),
    ];
    return { items: found.slice(0, limit), total: found.length };
  }

  /**
   * The sailing's box as the Loading Planner takes it (Council Outlay 14, C1): its counted shipments'
   * cargo lines under their job numbers, a Short-shipped one's left out. Read by everyone; a closed service's sailing too.
   */
  async planCargo(id: string, companyId: string): Promise<SailingPlanCargo> {
    const sailing = await this.get(id, companyId);
    const service = await coLoadingServiceService.get(sailing.serviceId, companyId);
    const linked = await repo.boxShipments(sailing.id, companyId);
    return planCargoOf(sailing, service.name, linked.map((s) => ({ ...s, cancelled: s.status === CANCELLED_STATUS })));
  }

  /**
   * What a loading plan linked to the sailing is to call it now; null when the company has no such
   * live sailing. A service not found leaves its name out of the reference; any other failure is
   * thrown, and the Loading Planner says it could not check the link (loadingPlan.service).
   */
  async referenceOf(id: string, companyId: string): Promise<string | null> {
    const row = isUuid(id) ? await repo.get(id, companyId) : null;
    if (!row) return null;
    const service = await coLoadingServiceService.get(row.serviceId, companyId).catch((err: unknown) => {
      if (err instanceof APIError && err.code === ErrCode.NotFound) return null;
      throw err;
    });
    return sailingReference(row, service?.name ?? "");
  }

  /** The sailing each of these shipments is on, by shipment, for the Shipments list's Sailing column: one read for the page. */
  async sailingsOfShipments(shipmentIds: string[], companyId: string): Promise<Map<string, { id: string; serviceId: string; name: string }>> {
    const rows = await repo.sailingsOf(shipmentIds, companyId);
    return new Map(rows.map((l) => [l.shipmentId, { id: l.sailingId, serviceId: l.serviceId, name: [l.vessel, l.voyage].filter(Boolean).join(" ") }]));
  }

  /**
   * A shipment's place in Co-Loading, for its own page (Council Outlay 14, A1): the sailing it is
   * on with how full that box is, and the sailings still to come it could go on - those of the open
   * services that stand for its Service Name and take its kind of shipment. No money.
   */
  async ofShipment(shipmentId: string, companyId: string): Promise<ShipmentSailing> {
    const [shipment] = isUuid(shipmentId) ? await repo.shipmentsToLink([shipmentId], companyId) : [];
    if (!shipment) throw APIError.notFound("Shipment not found");
    const [on, open, planningPct] = await Promise.all([
      repo.sailingOfShipment(shipment.id, companyId),
      coLoadingServiceService.list(companyId, "user"),
      coLoadingServiceService.planningVolumePct(companyId),
    ]);
    const own = shipment.serviceName.trim().toLowerCase();
    const services = own ? open.filter((s) => s.serviceName.trim().toLowerCase() === own && !oddInBox(s.mode, shipment, s.direction)) : [];
    // A closed service's sailing still shows on its shipment: it stays in the app.
    const onService = on ? (services.find((s) => s.id === on.serviceId) ?? (await coLoadingServiceService.get(on.serviceId, companyId))) : null;
    // It moves within the service it is on, also once its Service Name says another: that one's sailings are offered too.
    const offered = onService && onService.closedAt === null && !services.some((s) => s.id === onService.id) ? [...services, onService] : services;
    const coming = await repo.comingOfServices(offered.map((s) => s.id), companyId, today());
    const boxes = [...(on && !coming.some((c) => c.id === on.id) ? [on] : []), ...coming];
    const [cargo, booked] = await Promise.all([repo.boxShipmentsOf(boxes.map((c) => c.id), companyId), waitingInBoxes(boxes, companyId)]);
    const withFill = (r: CoLoadingSailingRecord, service: { name: string; mode: string; direction: string; inlandWeightKg: number | null; transitDays: number | null; hubDays: number | null }) => ({
      ...toItem(r, service),
      serviceLabel: service.name,
      fill: boxFillOf(fillOf(r, service, planningPct, cargo.get(r.id) ?? [], booked.get(r.id))),
    });
    // Its parties' screening for the mark beside its sailing (Test Council S2-Q2), read with it, where Co-Loading is for it.
    const screening = on || services.length > 0 ? await this.partiesScreeningOf([shipment.id], companyId) : null;
    const mine = screening?.byShipment.get(shipment.id);
    const off = on ? null : await repo.lastOffOf(shipment.id, companyId);
    return {
      on: on && onService ? { ...withFill(on, onService), serviceClosed: onService.closedAt !== null } : null,
      ...(off ? { takenOff: { vessel: off.vessel, voyage: off.voyage, cancelled: off.removedReason === "cancelled" } } : {}),
      services: services.map((s) => ({ id: s.id, name: s.name })),
      coming: coming.flatMap((c) => {
        const service = offered.find((s) => s.id === c.serviceId);
        return service ? [withFill(c, service)] : [];
      }),
      ...(screening ? { screening: mine ?? { read: screening.read, parties: [], unscreened: 0, hits: 0 } } : {}),
    };
  }

  /**
   * These shipments' parties in sanctions screening (Test Council S2-Q2), by shipment, for the reads that show the mark
   * with what they already load: a shipment's sailing chip, and the shipments Link shipments offers.
   */
  async partiesScreeningOf(shipmentIds: readonly string[], companyId: string): Promise<{ read: boolean; byShipment: Map<string, ShipmentPartiesScreening> }> {
    const { read, shipments } = await coLoadingPartyScreeningService.ofShipments(shipmentIds, companyId);
    return { read, byShipment: new Map(shipments.map((s) => [s.shipmentId, { read, parties: s.parties, unscreened: s.unscreened, hits: s.hits }])) };
  }

  /**
   * The live sailing each of these shipments is linked to, for Warehouse (Owl Council 2, T14): a warehouse
   * container shows the sailing its houses are booked on. Ids that are no ids are left out: they match nothing.
   */
  async linkedSailingsOf(shipmentIds: readonly string[], companyId: string): Promise<{ shipmentId: string; sailingId: string; serviceId: string; vessel: string; voyage: string }[]> {
    const ids = [...new Set(shipmentIds.filter(isUuid))];
    return ids.length > 0 ? repo.sailingsOf(ids, companyId) : [];
  }

  /**
   * A service's next sailings, for a Sea LCL quote that names it (Council Outlay 14, C7): its first
   * `count` sailings still to come, each as the board shows it (board) - the box's fill and the room
   * left. For everyone; no money. Only of an open sea LCL service, as the quote offers them: a closed one,
   * one whose mode was changed since, or one the company does not have, gives none and says it is not open.
   */
  async nextOfService(serviceId: string, companyId: string, count: number): Promise<{ open: boolean; name: string; sailings: CoLoadingBoard["sailings"] }> {
    const service = (await coLoadingServiceService.list(companyId, "user")).find((s) => s.id === serviceId && s.mode === "sea_lcl");
    if (!service) return { open: false, name: "", sailings: [] };
    const [coming, planningPct] = await Promise.all([repo.comingOfServices([service.id], companyId, today()), coLoadingServiceService.planningVolumePct(companyId)]);
    // One with no departure date whose cut-off has passed is late, as the board marks it: not a next one.
    const next = coming.filter((c) => !sailingLate(c, today())).slice(0, count);
    return { open: true, name: service.name, sailings: await this.asOnBoard(next, [service], planningPct, companyId) };
  }

  /** These sailings as the board shows them: how full each box is and the room left. No money. */
  private async asOnBoard(rows: CoLoadingSailingRecord[], services: CoLoadingServiceItem[], planningPct: number, companyId: string): Promise<CoLoadingBoard["sailings"]> {
    const serviceOf = (c: CoLoadingSailingRecord) => services.find((s) => s.id === c.serviceId);
    const [cargo, arrivals, booked] = await Promise.all([repo.boxShipmentsOf(rows.map((c) => c.id), companyId), masterJobArrivalsOf(rows, serviceOf, companyId), waitingInBoxes(rows, companyId)]);
    return rows.flatMap((c) => {
      const service = serviceOf(c);
      if (!service) return [];
      const box = fillOf(c, service, planningPct, cargo.get(c.id) ?? [], booked.get(c.id));
      return [
        {
          ...toItem(c, service),
          ...arrivals.get(c.id),
          serviceLabel: service.name,
          fill: boxFillOf(box),
          free: { cbm: box.volume?.free ?? null, kg: box.weight?.free ?? null },
          cancelled: box.notCounted,
          dangerous: box.rows.filter(dangerousAboard).length,
        },
      ];
    });
  }

  /**
   * What a Sea LCL quote shows while it is open (Council Outlay 19, S6-S8): the service's next sailings as they are now,
   * the one the quote names wherever it stands, and the least a shipment should earn. For everyone.
   */
  async forQuote(serviceId: string, sailingId: string | undefined, companyId: string, count: number): Promise<SailingsForQuote> {
    const next = await this.nextOfService(serviceId, companyId, count);
    if (!next.open) return { ...next, named: null, minEarningPerWm: null };
    const [service, floors, row] = await Promise.all([coLoadingServiceService.get(serviceId, companyId), coLoadingServiceService.minEarnings(companyId), sailingId && isUuid(sailingId) ? repo.getKept(sailingId, companyId) : null]);
    const kept = row && row.serviceId === service.id ? row : null;
    const own = kept?.cancelledAt ? null : kept;
    const named = own ? (next.sailings.find((s) => s.id === own.id) ?? (await this.asOnBoard([own], [service], await coLoadingServiceService.planningVolumePct(companyId), companyId))[0] ?? null) : null;
    return { ...next, named, ...(kept?.cancelledAt ? { namedCancelled: true as const } : {}), minEarningPerWm: floors.get(service.id) ?? null };
  }

  /** The LCL space sales can sell now (Council Outlay 19, S8): the open services' sailings that take cargo and have room, by cut-off, the soonest first; those with none last. */
  async freeSpace(companyId: string): Promise<SailingToSell[]> {
    const services = (await coLoadingServiceService.list(companyId, "user")).filter((s) => s.mode === "sea_lcl");
    const [coming, planningPct, floors] = await Promise.all([repo.comingOfServices(services.map((s) => s.id), companyId, today()), coLoadingServiceService.planningVolumePct(companyId), coLoadingServiceService.minEarnings(companyId)]);
    const now = rightNow();
    const shown = await this.asOnBoard(coming.filter((c) => quotedClosed(c, now) === null), services, planningPct, companyId);
    return shown
      .filter((s) => (s.free.cbm !== null || s.free.kg !== null) && (s.free.cbm ?? 1) > 0 && (s.free.kg ?? 1) > 0)
      .map((s) => ({ ...s, minEarningPerWm: floors.get(s.serviceId) ?? null }))
      .sort((a, b) => byDay(a.cutoffDate, b.cutoffDate) || byDay(a.departureDate, b.departureDate));
  }
}
