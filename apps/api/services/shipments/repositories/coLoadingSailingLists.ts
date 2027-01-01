// The Co-Loading sailings' repository, its second part: the lists of sailings - of a service, on the board, on the water, of a
// month. Reads only. Used through coLoadingSailing.repository.

import { and, asc, between, count, desc, eq, exists, gte, inArray, isNotNull, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import { isUuid } from "../../../lib/uuid";
import { db } from "../db/db";
import { coLoadingSailingTable as sailings, type CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../schemas/coLoadingSailingShipment.schema";
import { coLoadingBoxCostChangeTable as costChanges, coLoadingBoxCostTable as boxCosts } from "../schemas/coLoadingBoxCost.schema";
import { masterJobTable } from "../schemas/masterJob.schema";
import { shipmentTable } from "../schemas/shipment.schema";
import { serviceNameKey, waitingForBox } from "./shipment.repository";
import { boxFigures } from "../lib/boxUtilization";
import { MONTH_READ_LIMIT } from "../lib/coLoadingAccruals";
import { dueDay, ofExportService, onWater, slippedSince, stillHere } from "./coLoadingSailingShared";
import { CoLoadingSailingCargo } from "./coLoadingSailingCargo";

/** The lists of sailings, always read within one company. */
export class CoLoadingSailingLists extends CoLoadingSailingCargo {
  /** The service's live sailings, the last one made first; the page orders them by departure. */
  async listByService(serviceId: string, companyId: string): Promise<CoLoadingSailingRecord[]> {
    return db
      .select()
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), eq(sailings.serviceId, serviceId), isNull(sailings.deletedAt)))
      .orderBy(desc(sailings.createdAt), desc(sailings.id));
  }

  /** The live sailing, or null; an id that is none finds nothing, never the database's error. */
  async get(id: string, companyId: string): Promise<CoLoadingSailingRecord | null> {
    if (!isUuid(id)) return null;
    const [row] = await db
      .select()
      .from(sailings)
      .where(and(eq(sailings.id, id), eq(sailings.companyId, companyId), isNull(sailings.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /** The live sailing, or the cancelled one (Council Outlay 19, K14): for its page, its history and its customers to tell only. All else goes by `get`, so nothing of a cancelled one is changed or offered. */
  async getKept(id: string, companyId: string): Promise<CoLoadingSailingRecord | null> {
    if (!isUuid(id)) return null;
    const [row] = await db
      .select()
      .from(sailings)
      .where(and(eq(sailings.id, id), eq(sailings.companyId, companyId), or(isNull(sailings.deletedAt), isNotNull(sailings.cancelledAt))))
      .limit(1);
    return row ?? null;
  }

  /** The cancelled sailings of these services, the last one first. `since`: only those cancelled from then on. */
  async cancelledOf(serviceIds: string[], companyId: string, limit: number, since?: Date): Promise<CoLoadingSailingRecord[]> {
    if (serviceIds.length === 0) return [];
    return db
      .select()
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), inArray(sailings.serviceId, serviceIds), isNotNull(sailings.cancelledAt), since ? gte(sailings.cancelledAt, since) : undefined))
      .orderBy(desc(sailings.cancelledAt), desc(sailings.id))
      .limit(limit);
  }

  /** The live sailing that has this Master Job as its own, if any: a Master Job belongs to one sailing. */
  async sailingOfMasterJob(masterJobId: string, companyId: string): Promise<CoLoadingSailingRecord | null> {
    const [row] = await db.select().from(sailings).where(and(eq(sailings.companyId, companyId), eq(sailings.masterJobId, masterJobId), isNull(sailings.deletedAt))).limit(1);
    return row ?? null;
  }

  /** The carrier's ETA and the ATA these Master Jobs hold, by Master Job; one with neither, or deleted, is left out. */
  async masterJobArrivals(masterJobIds: string[], companyId: string): Promise<Map<string, { estimatedArrival: string | null; actualArrival: string | null }>> {
    if (masterJobIds.length === 0) return new Map();
    const rows = await db
      .select({ id: masterJobTable.id, estimatedArrival: masterJobTable.estimatedArrival, actualArrival: masterJobTable.actualArrival })
      .from(masterJobTable)
      .where(and(eq(masterJobTable.companyId, companyId), inArray(masterJobTable.id, masterJobIds), isNull(masterJobTable.deletedAt)));
    return new Map(rows.filter((r) => r.estimatedArrival || r.actualArrival).map(({ id, ...arrival }) => [id, arrival]));
  }

  /**
   * The sailings of these services still to come: no departure date yet, or one of `today` or
   * later, and not set to Departed or a later stage by hand. The soonest first, the undated ones last.
   * `withSlipped` (the board, Owl Council 2, L5): also the ones whose departure date has passed while
   * their stage still says Open or Closed for cargo - the vessel slipped, or nobody set Departed. They
   * stay in sight until somebody moves the date or the stage; nothing new is offered onto them. Only
   * those of the last SLIPPED_DAYS days, read apart with a cap of their own, the latest first, so
   * old ones never push the sailings to come out of the 200 (Test Council S1-09); the older ones are
   * counted (slippedBeforeOfServices). On the board one with no departure date is judged by its
   * cut-off (dueDay): it slipped once that has passed. It has not left, so cargo may still go on it:
   * without `withSlipped` it is read as before.
   */
  async comingOfServices(serviceIds: string[], companyId: string, today: string, withSlipped = false): Promise<CoLoadingSailingRecord[]> {
    if (serviceIds.length === 0) return [];
    const ofServices = stillHere(serviceIds, companyId);
    const coming = db
      .select()
      .from(sailings)
      .where(and(ofServices, withSlipped ? sql`(${dueDay} IS NULL OR ${dueDay} >= ${today})` : or(isNull(sailings.departureDate), gte(sailings.departureDate, today))))
      .orderBy(asc(sailings.departureDate), asc(sailings.createdAt))
      .limit(200);
    if (!withSlipped) return coming;
    const [ahead, slipped] = await Promise.all([
      coming,
      db
        .select()
        .from(sailings)
        .where(and(ofServices, sql`${dueDay} < ${today}`, sql`${dueDay} >= ${slippedSince(today)}`))
        .orderBy(desc(dueDay), desc(sailings.createdAt))
        .limit(100),
    ]);
    return [...slipped, ...ahead];
  }

  /**
   * How many sailings of each of these services slipped longer ago than the board shows (Test
   * Council S1-09): their departure date - without one, their cut-off (dueDay) - is more than
   * SLIPPED_DAYS days before `today` and their stage still says Open or Closed for cargo. Only
   * services that have any.
   */
  async slippedBeforeOfServices(serviceIds: string[], companyId: string, today: string): Promise<{ serviceId: string; sailings: number }[]> {
    if (serviceIds.length === 0) return [];
    return db
      .select({ serviceId: sailings.serviceId, sailings: count() })
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), inArray(sailings.serviceId, serviceIds), isNull(sailings.deletedAt), inArray(sailings.stage, ["open", "closed"]), sql`${dueDay} < ${slippedSince(today)}`))
      .groupBy(sailings.serviceId);
  }

  /**
   * The sailings of these services on the water (Owl Council 2, L6): set to Departed or Arrived and
   * not yet Devanned - the box has left and its work is not done. An export box is unpacked abroad,
   * not at our hub: its work here ends once it has Arrived (Test Council S1-Q3 (b)). The last to
   * leave first; at most 100. `arrivedSince`: for the agent portal - the agent abroad unpacks an export box, so one that has
   * arrived stays listed while it was set to Arrived, or Devanned, since then (Council Outlay 18, D3), and so does an import box
   * that was unpacked here, for the agent who sent it (B8).
   */
  async onTheWaterOfServices(serviceIds: string[], companyId: string, arrivedSince?: Date): Promise<CoLoadingSailingRecord[]> {
    if (serviceIds.length === 0) return [];
    return db
      .select()
      .from(sailings)
      .where(onWater(serviceIds, companyId, arrivedSince))
      .orderBy(desc(sailings.departureDate), desc(sailings.createdAt))
      .limit(100);
  }

  /** Every live sailing of the company whose work is not done (Council Outlay 19, C6): not Devanned, nor an export box that has Arrived. */
  async notFinished(companyId: string): Promise<Pick<CoLoadingSailingRecord, "id" | "serviceId" | "vessel" | "voyage" | "stage">[]> {
    return db
      .select({ id: sailings.id, serviceId: sailings.serviceId, vessel: sailings.vessel, voyage: sailings.voyage, stage: sailings.stage })
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), isNull(sailings.deletedAt), or(inArray(sailings.stage, ["open", "closed", "departed"]), and(eq(sailings.stage, "arrived"), sql`NOT ${ofExportService}`))));
  }

  /** How many sailings the agent portal's two lists have in all (comingOfServices with the slipped ones, onTheWaterOfServices): the lists stop at their limits. */
  async agentTotals(serviceIds: string[], companyId: string, today: string, arrivedSince: Date): Promise<{ coming: number; onTheWater: number }> {
    if (serviceIds.length === 0) return { coming: 0, onTheWater: 0 };
    const [[coming], [water]] = await Promise.all([
      db.select({ n: count() }).from(sailings).where(and(stillHere(serviceIds, companyId), sql`(${dueDay} IS NULL OR ${dueDay} >= ${slippedSince(today)})`)),
      db.select({ n: count() }).from(sailings).where(onWater(serviceIds, companyId, arrivedSince)),
    ]);
    return { coming: coming?.n ?? 0, onTheWater: water?.n ?? 0 };
  }

  /**
   * Every live sailing of these services, the newest first: what the main search looks through. All of them, so an old
   * one is found and counted too; only what the search reads and shows, as they grow with the years.
   */
  async listOfServices(serviceIds: string[], companyId: string): Promise<Pick<CoLoadingSailingRecord, "id" | "serviceId" | "vessel" | "voyage" | "pol" | "pod" | "hub" | "cutoffDate" | "departureDate">[]> {
    if (serviceIds.length === 0) return [];
    return db
      .select({
        id: sailings.id,
        serviceId: sailings.serviceId,
        vessel: sailings.vessel,
        voyage: sailings.voyage,
        pol: sailings.pol,
        pod: sailings.pod,
        hub: sailings.hub,
        cutoffDate: sailings.cutoffDate,
        departureDate: sailings.departureDate,
      })
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), inArray(sailings.serviceId, serviceIds), isNull(sailings.deletedAt)))
      .orderBy(desc(sailings.createdAt));
  }

  /**
   * The company's live shipments still waiting for a box (shipment.repository waitingForBox: on no
   * sailing, not cancelled, not yet departed, made since the day the waiting lists count from or taken off a sailing),
   * counted by Service Name - read as a service's page reads it (serviceNameKey) - mode, load
   * type and Trade Direction: what each service's waiting shipments are worked out from. One with no Service Name
   * belongs to no service.
   */
  async waitingByKind(companyId: string): Promise<{ serviceName: string; freightMode: string; loadType: string; tradeDirection: string; shipments: number; volumeCbm: number; weightKg: number }[]> {
    // One row a shipment, added up here: how much waits (Council Outlay 19, K7) is what each would bring into a box by the
    // box's own rule (lib/boxUtilization boxFigures: its Dimensions lines, a figure they lack from its typed totals, then
    // its containers), which SQL cannot say. Read as a linked shipment's cargo is (cargoOfShipments).
    const rows = await db
      .select({ id: shipmentTable.id, serviceName: sql<string>`${serviceNameKey()}`, freightMode: shipmentTable.freightMode, loadType: shipmentTable.loadType, tradeDirection: shipmentTable.tradeDirection })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), sql`${serviceNameKey()} <> ''`, waitingForBox()));
    const cargoOf = await this.cargoOfShipments(rows.map((r) => r.id), companyId);
    const kinds = new Map<string, { serviceName: string; freightMode: string; loadType: string; tradeDirection: string; shipments: number; volumeCbm: number; weightKg: number }>();
    for (const r of rows) {
      const kind = { serviceName: r.serviceName, freightMode: r.freightMode ?? "", loadType: r.loadType ?? "", tradeDirection: r.tradeDirection ?? "" };
      const key = JSON.stringify(kind);
      const sum = kinds.get(key) ?? { ...kind, shipments: 0, volumeCbm: 0, weightKg: 0 };
      const own = cargoOf.get(r.id);
      const cargo = own ? boxFigures(own) : { volumeCbm: 0, weightKg: 0 };
      kinds.set(key, { ...sum, shipments: sum.shipments + 1, volumeCbm: sum.volumeCbm + cargo.volumeCbm, weightKg: sum.weightKg + cargo.weightKg });
    }
    return [...kinds.values()];
  }

  /** Whose shipments wait for a box of the service that stands for this Service Name, each customer once: they are coming, whatever they last sailed on. */
  async waitingCustomersOf(serviceName: string, companyId: string): Promise<{ customer: string; customerId: string | null }[]> {
    const own = serviceName.trim().toLowerCase();
    if (!own) return [];
    return db
      .selectDistinct({ customer: shipmentTable.customer, customerId: shipmentTable.customerId })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), sql`${serviceNameKey()} = ${own}`, waitingForBox()));
  }

  /**
   * The company's sailings, of every service, whose departure date falls between `from` and `to`
   * (YYYY-MM-DD, both counted): a month's departures (Owl Council 2, F10).
   */
  async departedBetween(companyId: string, from: string, to: string): Promise<CoLoadingSailingRecord[]> {
    return db
      .select()
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), isNull(sailings.deletedAt), gte(sailings.departureDate, from), lte(sailings.departureDate, to)))
      .orderBy(asc(sailings.departureDate), asc(sailings.createdAt))
      .limit(MONTH_READ_LIMIT);
  }

  /**
   * The company's sailings, of every service, whose departure date is on or after `from` and before
   * `before` (YYYY-MM-DD), the newest first, at most `limit` (Review money M3, the owner's "yes"): the
   * earlier months a month's accrual list looks back into for boxes still open. Newest first, so a
   * read cut at the limit leaves out the oldest - the list then says how far back it looked.
   */
  async departedBefore(companyId: string, from: string, before: string, limit: number): Promise<CoLoadingSailingRecord[]> {
    return db
      .select()
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), isNull(sailings.deletedAt), gte(sailings.departureDate, from), sql`${sailings.departureDate} < ${before}`))
      .orderBy(desc(sailings.departureDate), desc(sailings.createdAt))
      .limit(limit);
  }

  /** How many of the company's live sailings have a departure date before `before` (Review money M3): those the accrual list does not look back to. */
  async countDepartedBefore(companyId: string, before: string): Promise<number> {
    const [row] = await db
      .select({ n: count() })
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), isNull(sailings.deletedAt), sql`${sailings.departureDate} < ${before}`));
    return Number(row?.n ?? 0);
  }

  /**
   * The company's sailings, of every service, that have left with no departure date (Test Council
   * S2-08, Review money minor 8): set to Departed before "Departed" asked for the day. No window of
   * departures holds them, so the accrual list reads them besides (lib/coLoadingAccruals accrualDayIn).
   */
  async leftWithoutDate(companyId: string): Promise<CoLoadingSailingRecord[]> {
    // The stages that have left (lib/coLoadingSailing stageHasLeft).
    const left = ["departed", "arrived", "devanned"];
    return db
      .select()
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), isNull(sailings.deletedAt), isNull(sailings.departureDate), inArray(sailings.stage, left)))
      .orderBy(asc(sailings.createdAt), asc(sailings.id))
      .limit(MONTH_READ_LIMIT);
  }

  /**
   * The company's sailings, of every service, with no departure date and never set to leave, whose box
   * has a cost set and a live shipment, not cancelled, with an ATA, ATD or ETA between `from` and `to`
   * (YYYY-MM-DD, both counted): the accrual list tells them to be looked at (CO31-2322). One read.
   */
  async notDepartedWithDates(companyId: string, from: string, to: string, cancelledStatus: string): Promise<CoLoadingSailingRecord[]> {
    // The stages that have left (lib/coLoadingSailing stageHasLeft): those are leftWithoutDate's.
    const left = ["departed", "arrived", "devanned"];
    return db
      .select()
      .from(sailings)
      .where(
        and(
          eq(sailings.companyId, companyId),
          isNull(sailings.deletedAt),
          isNull(sailings.departureDate),
          notInArray(sailings.stage, left),
          exists(
            db
              .select({ one: sql`1` })
              .from(boxCosts)
              .where(and(eq(boxCosts.companyId, companyId), eq(boxCosts.sailingId, sailings.id), isNotNull(boxCosts.amount), lte(boxCosts.containerNo, sailings.containerCount))),
          ),
          exists(
            db
              .select({ one: sql`1` })
              .from(links)
              .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
              .where(
                and(
                  eq(links.companyId, companyId),
                  eq(links.sailingId, sailings.id),
                  isNull(links.deletedAt),
                  eq(shipmentTable.companyId, companyId),
                  isNull(shipmentTable.deletedAt),
                  sql`${shipmentTable.status} <> ${cancelledStatus}`,
                  or(between(shipmentTable.actualArrival, from, to), between(shipmentTable.actualDeparture, from, to), between(shipmentTable.estimatedArrival, from, to)),
                ),
              ),
          ),
        ),
      )
      .orderBy(asc(sailings.createdAt), asc(sailings.id))
      .limit(MONTH_READ_LIMIT);
  }

  /**
   * The stage changes in these sailings' record of changes, the oldest first (Review 2 money M3): the
   * day a sailing with no departure date was set to Departed dates its box (lib/coLoadingAccruals
   * daySetToLeave). One read whatever the number of sailings.
   */
  async stageChangesOf(sailingIds: string[], companyId: string): Promise<{ sailingId: string; kind: string; oldNote: string; newNote: string; changedAt: Date }[]> {
    if (sailingIds.length === 0) return [];
    return db
      .select({ sailingId: costChanges.sailingId, kind: costChanges.kind, oldNote: costChanges.oldNote, newNote: costChanges.newNote, changedAt: costChanges.changedAt })
      .from(costChanges)
      .where(and(eq(costChanges.companyId, companyId), inArray(costChanges.sailingId, sailingIds), eq(costChanges.kind, "stage")))
      .orderBy(asc(costChanges.changedAt), asc(costChanges.id));
  }

  /**
   * Of these Master Jobs, those that are a live sailing's own (Review money minor 1): a box with no
   * Master Job of its own never reads another sailing's invoices as its own. One read.
   */
  async masterJobsOfSailings(masterJobIds: string[], companyId: string): Promise<Set<string>> {
    if (masterJobIds.length === 0) return new Set();
    const rows = await db
      .select({ masterJobId: sailings.masterJobId })
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), inArray(sailings.masterJobId, masterJobIds), isNull(sailings.deletedAt)));
    return new Set(rows.flatMap((r) => (r.masterJobId ? [r.masterJobId] : [])));
  }

  /**
   * How many counted shipments each of these sailings' boxes holds - its live links to live shipments
   * that are not cancelled - by sailing; one with none is left out (Review money minor 6). A count, no
   * cargo and no money: the trend leaves out the boxes that never sailed before it picks its sailings.
   */
  async countedShipmentsOf(sailingIds: string[], companyId: string, cancelledStatus: string): Promise<Map<string, number>> {
    if (sailingIds.length === 0) return new Map();
    const rows = await db
      .select({ sailingId: links.sailingId, shipments: count() })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .where(
        and(
          eq(links.companyId, companyId),
          inArray(links.sailingId, sailingIds),
          isNull(links.deletedAt),
          eq(shipmentTable.companyId, companyId),
          isNull(shipmentTable.deletedAt),
          sql`${shipmentTable.status} <> ${cancelledStatus}`,
        ),
      )
      .groupBy(links.sailingId);
    return new Map(rows.map((r) => [r.sailingId, Number(r.shipments)]));
  }
}
