// The Co-Loading sailings' repository, its first part: the shipments of a box, their cargo and their parties. Reads only.
// Used through coLoadingSailing.repository.

import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, type Tx } from "../db/db";
import { coLoadingSailingTable as sailings, type CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../schemas/coLoadingSailingShipment.schema";
import { cargoDimensionTable as dimensions } from "../schemas/cargoDimension.schema";
import { containerTable } from "../schemas/container.schema";
import { shipmentTable } from "../schemas/shipment.schema";
import { coLoadingPartyScreeningRepository } from "./coLoadingPartyScreening.repository";
import type { MeasuredFigures } from "../interfaces/interfaces";
import { type BoxShipment } from "../lib/boxUtilization";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { coLoadingAgentCargoTable as agentCargo } from "../schemas/coLoadingAgentCargo.schema";
import type { ShipmentParties } from "../lib/coLoadingScreening";
import type { DepartureLinkRow, LinkedCargo } from "./coLoadingSailingShared";

/** The shipments of the sailings' boxes, always read within one company. */
export class CoLoadingSailingCargo {
  /** The company's live shipments of these ids, as linking judges them: reference, status, Service Name and what kind of shipment it is. */
  async shipmentsToLink(shipmentIds: string[], companyId: string): Promise<{ id: string; jobNumber: string; status: string; serviceName: string; freightMode: string; loadType: string; tradeDirection: string; department: string; mrn: string; customsDeadline: string; customsProcedure: string }[]> {
    if (shipmentIds.length === 0) return [];
    return db
      .select({ id: shipmentTable.id, jobNumber: shipmentTable.jobNumber, status: shipmentTable.status, serviceName: shipmentTable.serviceName, freightMode: shipmentTable.freightMode, loadType: shipmentTable.loadType, tradeDirection: shipmentTable.tradeDirection, department: shipmentTable.department, mrn: shipmentTable.mrn, customsDeadline: shipmentTable.customsDeadline, customsProcedure: shipmentTable.customsProcedure })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, shipmentIds), isNull(shipmentTable.deletedAt)));
  }

  /** The live sailings these shipments are on now (their live links), with each sailing's vessel and voyage. */
  async sailingsOf(shipmentIds: string[], companyId: string): Promise<{ shipmentId: string; sailingId: string; serviceId: string; loadState: string; vessel: string; voyage: string }[]> {
    if (shipmentIds.length === 0) return [];
    return db
      .select({ shipmentId: links.shipmentId, sailingId: links.sailingId, serviceId: sailings.serviceId, loadState: links.loadState, vessel: sailings.vessel, voyage: sailings.voyage })
      .from(links)
      .innerJoin(sailings, eq(sailings.id, links.sailingId))
      .where(and(eq(links.companyId, companyId), inArray(links.shipmentId, shipmentIds), isNull(links.deletedAt), eq(sailings.companyId, companyId), isNull(sailings.deletedAt)));
  }

  /** A shipment's job number and the people on it, for a notice in its chat; null when it is not found. */
  async peopleOf(shipmentId: string, companyId: string): Promise<{ jobNumber: string; personInCharge: string; holidayCover: string; salesPerson: string } | null> {
    const [row] = await db
      .select({ jobNumber: shipmentTable.jobNumber, personInCharge: shipmentTable.personInCharge, holidayCover: shipmentTable.holidayCover, salesPerson: shipmentTable.salesPerson })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.id, shipmentId), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /**
   * The shipments that were not in this Master Job's box: Short-shipped on the live sailing it belongs to, or left behind
   * there before the Master Job was taken off that sailing, or before they were - as long as they stay on it (keepLeftBehind).
   */
  async leftBehindOf(masterJobId: string, companyId: string, tx?: Tx): Promise<Set<string>> {
    const rows = await (tx ?? db)
      .select({ id: links.shipmentId })
      .from(links)
      .innerJoin(sailings, eq(sailings.id, links.sailingId))
      .where(
        and(
          eq(links.companyId, companyId),
          eq(links.loadState, "short_shipped"),
          eq(sailings.companyId, companyId),
          or(and(isNull(links.deletedAt), eq(sailings.masterJobId, masterJobId), isNull(sailings.deletedAt)), eq(links.leftBehindMasterJobId, masterJobId)),
        ),
      );
    return new Set(rows.map((r) => r.id));
  }

  /** leftBehindOf for several Master Jobs in one query: each one's shipments. Every one of the company's when `masterJobIds` is left out. */
  async leftBehindOfEach(masterJobIds: string[] | undefined, companyId: string): Promise<Map<string, Set<string>>> {
    const out = new Map<string, Set<string>>();
    if (masterJobIds?.length === 0) return out;
    const rows = await db
      .select({ id: links.shipmentId, kept: links.leftBehindMasterJobId, live: sql<string | null>`CASE WHEN ${links.deletedAt} IS NULL AND ${sailings.deletedAt} IS NULL THEN ${sailings.masterJobId}::text END` })
      .from(links)
      .innerJoin(sailings, eq(sailings.id, links.sailingId))
      .where(
        and(
          eq(links.companyId, companyId),
          eq(links.loadState, "short_shipped"),
          eq(sailings.companyId, companyId),
          masterJobIds && or(inArray(sailings.masterJobId, masterJobIds), inArray(links.leftBehindMasterJobId, masterJobIds)),
        ),
      );
    for (const r of rows) {
      for (const masterJobId of [r.kept, r.live]) if (masterJobId) out.set(masterJobId, (out.get(masterJobId) ?? new Set()).add(r.id));
    }
    return out;
  }

  /** Of these shipments, those that were not in the box of the Master Job they are on (leftBehindOf). */
  async leftBehindAmong(shipmentIds: string[], companyId: string): Promise<{ id: string; jobNumber: string; masterJobId: string }[]> {
    if (shipmentIds.length === 0) return [];
    const rows = await db
      .select({ id: shipmentTable.id, jobNumber: shipmentTable.jobNumber, masterJobId: shipmentTable.masterJobId })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, shipmentIds), isNotNull(shipmentTable.masterJobId), isNull(shipmentTable.deletedAt)))
      .orderBy(asc(shipmentTable.jobNumber));
    const behind = new Set<string>();
    for (const masterJobId of new Set(rows.map((r) => r.masterJobId!))) for (const id of await this.leftBehindOf(masterJobId, companyId)) behind.add(id);
    return rows.filter((r) => behind.has(r.id)).map(({ id, jobNumber, masterJobId }) => ({ id, jobNumber, masterJobId: masterJobId! }));
  }

  /** The sailing a shipment is on now (its live link to a live sailing), or null. */
  async sailingOfShipment(shipmentId: string, companyId: string): Promise<CoLoadingSailingRecord | null> {
    const [row] = await db
      .select({ sailing: sailings })
      .from(links)
      .innerJoin(sailings, eq(sailings.id, links.sailingId))
      .where(and(eq(links.companyId, companyId), eq(links.shipmentId, shipmentId), isNull(links.deletedAt), isNull(sailings.deletedAt)))
      .limit(1);
    return row?.sailing ?? null;
  }

  /** The sailing a shipment was last taken off - by hand, moved on or cancelled - whatever became of that sailing; null when it never was. */
  async lastOffOf(shipmentId: string, companyId: string): Promise<{ vessel: string; voyage: string; removedReason: string } | null> {
    const [row] = await db
      .select({ vessel: sailings.vessel, voyage: sailings.voyage, removedReason: links.removedReason })
      .from(links)
      .innerJoin(sailings, eq(sailings.id, links.sailingId))
      .where(and(eq(links.companyId, companyId), eq(sailings.companyId, companyId), eq(links.shipmentId, shipmentId), isNotNull(links.deletedAt)))
      .orderBy(desc(links.deletedAt))
      .limit(1);
    return row ?? null;
  }

  /** Whether the shipment did not go in the box of the sailing it is on: marked Short-shipped there. */
  async isShortShipped(shipmentId: string, companyId: string): Promise<boolean> {
    const [row] = await db
      .select({ loadState: links.loadState })
      .from(links)
      .innerJoin(sailings, eq(sailings.id, links.sailingId))
      .where(and(eq(links.companyId, companyId), eq(links.shipmentId, shipmentId), isNull(links.deletedAt), isNull(sailings.deletedAt)))
      .limit(1);
    return row?.loadState === "short_shipped";
  }

  /** The shipments taken off the sailing, the last one first: its history of removals. A deleted shipment is named too. */
  async removedFrom(sailingId: string, companyId: string) {
    const movedTo = alias(sailings, "moved_to");
    return db
      .select({
        note: links.removedNote,
        movedToVessel: movedTo.vessel,
        movedToVoyage: movedTo.voyage,
        shipmentId: links.shipmentId,
        jobNumber: shipmentTable.jobNumber,
        customer: shipmentTable.customer,
        removedAt: links.deletedAt,
        removedByName: links.removedByName,
        reason: links.removedReason,
        linkedByName: links.createdByName,
        linkedAt: links.createdAt,
      })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .leftJoin(movedTo, eq(movedTo.id, links.movedToSailingId))
      .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), isNotNull(links.deletedAt), eq(shipmentTable.companyId, companyId)))
      .orderBy(desc(links.deletedAt))
      .limit(200);
  }

  /**
   * The shipments in the sailing's box - its live links to live shipments - with the cargo figures
   * the box's fill is worked out from. Two reads whatever the number of shipments.
   */
  async boxShipments(sailingId: string, companyId: string): Promise<LinkedCargo[]> {
    return (await this.boxShipmentsOf([sailingId], companyId)).get(sailingId) ?? [];
  }

  /** The shipments loaded in part on another live sailing whose rest was said to come on this one (Council Outlay 19, W4); of a cancelled one nothing comes. */
  async restsSaidFor(sailingId: string, companyId: string): Promise<{ shipmentId: string; jobNumber: string; loadedColli: number | null; fromSailingId: string; vessel: string; voyage: string }[]> {
    return db
      .select({ shipmentId: shipmentTable.id, jobNumber: shipmentTable.jobNumber, loadedColli: links.loadedColli, fromSailingId: sailings.id, vessel: sailings.vessel, voyage: sailings.voyage })
      .from(links)
      .innerJoin(shipmentTable, and(eq(shipmentTable.id, links.shipmentId), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .innerJoin(sailings, and(eq(sailings.id, links.sailingId), eq(sailings.companyId, companyId), isNull(sailings.deletedAt)))
      .where(and(eq(links.companyId, companyId), eq(links.restSailingId, sailingId), eq(links.restDecision, "sailing"), eq(links.loadState, "loaded"), isNull(links.deletedAt), ne(shipmentTable.status, CANCELLED_STATUS)))
      .orderBy(asc(shipmentTable.jobNumber));
  }

  /** The same for several sailings at once, by sailing: three reads whatever the number of sailings. */
  async boxShipmentsOf(sailingIds: string[], companyId: string): Promise<Map<string, LinkedCargo[]>> {
    const bySailing = new Map<string, LinkedCargo[]>();
    if (sailingIds.length === 0) return bySailing;
    const restOn = alias(sailings, "rest_on");
    const rows = await db
      .select({
        sailingId: links.sailingId,
        id: shipmentTable.id,
        jobNumber: shipmentTable.jobNumber,
        customer: shipmentTable.customer,
        customerId: shipmentTable.customerId,
        status: shipmentTable.status,
        freightMode: shipmentTable.freightMode,
        loadType: shipmentTable.loadType,
        // What chooses the ČNB rates its money is valued at, and whether a master job shares costs into it (Earnings).
        tradeDirection: shipmentTable.tradeDirection,
        estimatedArrival: shipmentTable.estimatedArrival,
        estimatedDeparture: shipmentTable.estimatedDeparture,
        actualArrival: shipmentTable.actualArrival,
        actualDeparture: shipmentTable.actualDeparture,
        department: shipmentTable.department,
        plannedDeliveryDate: shipmentTable.plannedDeliveryDate,
        actualDeliveryDate: shipmentTable.actualDeliveryDate,
        masterJobId: shipmentTable.masterJobId,
        dangerous: shipmentTable.dangerous,
        outOfGauge: shipmentTable.outOfGauge,
        temperatureControlled: shipmentTable.temperatureControlled,
        // What customs holds of it (Council Outlay 19, C5).
        customsStatus: shipmentTable.customsStatus,
        customsProcedure: shipmentTable.customsProcedure,
        customsOffice: shipmentTable.customsOffice,
        customsDeadline: shipmentTable.customsDeadline,
        mrn: shipmentTable.mrn,
        linkedNote: links.linkedNote,
        linkedWeightKg: links.linkedWeightKg,
        linkedVolumeCbm: links.linkedVolumeCbm,
        loadState: links.loadState,
        shortReason: links.shortReason,
        shortNote: links.shortNote,
        loadedColli: links.loadedColli,
        // Where the rest of it went (Council Outlay 19, W4): its sailing named while that one is live.
        restDecision: links.restDecision,
        restSailingId: links.restSailingId,
        restNote: links.restNote,
        restByName: links.restByName,
        restAt: links.restAt,
        restOnId: restOn.id,
        restOnVessel: restOn.vessel,
        restOnVoyage: restOn.voyage,
        dangerousAtLink: links.dangerousAtLink,
        pcs: shipmentTable.pcs,
        totalWeightTons: shipmentTable.totalWeightTons,
        totalVolumeCbm: shipmentTable.totalVolumeCbm,
      })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .leftJoin(restOn, and(eq(restOn.id, links.restSailingId), eq(restOn.companyId, companyId), isNull(restOn.deletedAt)))
      .where(and(eq(links.companyId, companyId), inArray(links.sailingId, sailingIds), isNull(links.deletedAt), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)));
    if (rows.length === 0) return bySailing;
    const cargoOf = await this.cargoLinesOf(rows.map((r) => r.id), companyId);
    for (const { sailingId, restDecision, restSailingId, restNote, restByName, restAt, restOnId, restOnVessel, restOnVoyage, ...r } of rows) {
      const rest = restDecision ? { rest: { restDecision, restSailingId, restNote, restByName, restAt, restSailing: restOnId ? [restOnVessel, restOnVoyage].filter(Boolean).join(" ") || "another sailing" : null } } : {};
      const shipment = { ...r, ...rest, ...cargoOf(r.id) };
      const list = bySailing.get(sailingId);
      if (list) list.push(shipment);
      else bySailing.set(sailingId, [shipment]);
    }
    return bySailing;
  }

  /** What these shipments' figures in a box are read from (lib/boxUtilization boxFigures), by shipment id: for cargo not in one yet. */
  async cargoOfShipments(shipmentIds: string[], companyId: string): Promise<Map<string, Pick<BoxShipment, "pcs" | "totalWeightTons" | "totalVolumeCbm" | "cargoDimensions" | "containers" | "freightMode" | "dangerous" | "accepted">>> {
    if (shipmentIds.length === 0) return new Map();
    const rows = await db
      .select({ id: shipmentTable.id, freightMode: shipmentTable.freightMode, dangerous: shipmentTable.dangerous, pcs: shipmentTable.pcs, totalWeightTons: shipmentTable.totalWeightTons, totalVolumeCbm: shipmentTable.totalVolumeCbm })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, shipmentIds), isNull(shipmentTable.deletedAt)));
    const cargoOf = await this.cargoLinesOf(rows.map((r) => r.id), companyId);
    return new Map(rows.map(({ id, ...r }) => [id, { ...r, ...cargoOf(id) }]));
  }

  /** The cargo dimension lines, the container rows and the accepted measured figures of these shipments, by shipment id: three reads whatever their number. */
  private async cargoLinesOf(shipmentIds: string[], companyId: string): Promise<(id: string) => { cargoDimensions: BoxShipment["cargoDimensions"]; containers: NonNullable<BoxShipment["containers"]>; accepted: MeasuredFigures | null }> {
    if (shipmentIds.length === 0) return () => ({ cargoDimensions: [], containers: [], accepted: null });
    const lines = await db
      .select({
        shipmentId: dimensions.shipmentId,
        pieces: dimensions.pieces,
        lengthCm: dimensions.lengthCm,
        widthCm: dimensions.widthCm,
        heightCm: dimensions.heightCm,
        weightPerPcKg: dimensions.weightPerPcKg,
        volumePerPcM3: dimensions.volumePerPcM3,
        stackable: dimensions.stackable,
        // The dangerous goods a line names, for the box's dangerous-cargo card.
        adrUn: dimensions.adrUn,
        adrClass: dimensions.adrClass,
        // Either marks the line as dangerous in a plan of the box.
        adrPackingGroup: dimensions.adrPackingGroup,
        adrLimitedQuantity: dimensions.adrLimitedQuantity,
        // What the line is called in a plan of the box.
        packageType: dimensions.packageType,
      })
      .from(dimensions)
      .where(and(eq(dimensions.companyId, companyId), inArray(dimensions.shipmentId, shipmentIds), isNull(dimensions.deletedAt)))
      .orderBy(asc(dimensions.shipmentId), asc(dimensions.position));
    const byShipment = new Map<string, BoxShipment["cargoDimensions"]>();
    for (const { shipmentId, ...line } of lines) {
      const list = byShipment.get(shipmentId);
      if (list) list.push(line);
      else byShipment.set(shipmentId, [line]);
    }
    // Its own rows of the containers it is in, for a figure it has nowhere else (lib/boxUtilization boxFigures).
    const inContainers = await db
      .select({ shipmentId: containerTable.shipmentId, packages: containerTable.packages, grossWeight: containerTable.grossWeight, volume: containerTable.volume })
      .from(containerTable)
      .where(and(eq(containerTable.companyId, companyId), inArray(containerTable.shipmentId, shipmentIds), isNull(containerTable.deletedAt)));
    const containersOf = new Map<string, NonNullable<BoxShipment["containers"]>>();
    for (const { shipmentId, ...container } of inContainers) {
      const list = containersOf.get(shipmentId);
      if (list) list.push(container);
      else containersOf.set(shipmentId, [container]);
    }
    // What its handling agent measured and we accepted; no longer once the shipment names another agent.
    const measured = await db
      .select({ shipmentId: agentCargo.shipmentId, accepted: agentCargo.accepted })
      .from(agentCargo)
      .innerJoin(shipmentTable, and(eq(shipmentTable.id, agentCargo.shipmentId), eq(shipmentTable.companyId, companyId), eq(shipmentTable.agentId, agentCargo.agentCustomerId)))
      .where(and(eq(agentCargo.companyId, companyId), inArray(agentCargo.shipmentId, shipmentIds), eq(agentCargo.status, "confirmed"), isNull(agentCargo.deletedAt), isNotNull(agentCargo.accepted)));
    const acceptedOf = new Map(measured.map((m) => [m.shipmentId, m.accepted]));
    return (id) => ({ cargoDimensions: byShipment.get(id) ?? [], containers: containersOf.get(id) ?? [], accepted: acceptedOf.get(id) ?? null });
  }

  /** The live shipments of these sailings that name this company as their Agent, as the agent portal names them. */
  async agentShipmentsOf(sailingIds: string[], agentCustomerId: string, companyId: string): Promise<{ sailingId: string; shipmentId: string; shipper: string; consignee: string; houseBolNumber: string }[]> {
    if (sailingIds.length === 0) return [];
    return db
      .select({ sailingId: links.sailingId, shipmentId: shipmentTable.id, shipper: shipmentTable.shipper, consignee: shipmentTable.consignee, houseBolNumber: shipmentTable.houseBolNumber })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .where(and(eq(links.companyId, companyId), inArray(links.sailingId, sailingIds), isNull(links.deletedAt), eq(shipmentTable.companyId, companyId), eq(shipmentTable.agentId, agentCustomerId), isNull(shipmentTable.deletedAt)));
  }

  /** What the papers of a sailing's live shipments name, by shipment id: for the manifest of the agent who unpacks the box. */
  async boxPapersOf(sailingId: string, companyId: string): Promise<Map<string, { shipper: string; consignee: string; houseBolNumber: string }>> {
    const rows = await db
      .select({ id: shipmentTable.id, shipper: shipmentTable.shipper, consignee: shipmentTable.consignee, houseBolNumber: shipmentTable.houseBolNumber })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), isNull(links.deletedAt), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)));
    return new Map(rows.map(({ id, ...papers }) => [id, papers]));
  }

  /**
   * The parties of these sailings' live shipments (Owl Council 2, C9): Customer, Shipper and
   * Consignee, each with its Customer Database id where one was picked, and the screenings recorded
   * for the names typed by hand (Test Council S2-Q3). Two reads whatever the number of sailings.
   */
  async partiesOf(sailingIds: string[], companyId: string): Promise<(ShipmentParties & { sailingId: string; linkedAt: Date })[]> {
    if (sailingIds.length === 0) return [];
    const rows = await db
      .select({
        sailingId: links.sailingId,
        shipmentId: shipmentTable.id,
        jobNumber: shipmentTable.jobNumber,
        status: shipmentTable.status,
        customerId: shipmentTable.customerId,
        customer: shipmentTable.customer,
        shipperId: shipmentTable.shipperId,
        shipper: shipmentTable.shipper,
        consigneeId: shipmentTable.consigneeId,
        consignee: shipmentTable.consignee,
        agentId: shipmentTable.agentId,
        agent: shipmentTable.agent,
        principalPartyId: shipmentTable.principalPartyId,
        principalParty: shipmentTable.principalParty,
        loadState: links.loadState,
        linkedAt: links.createdAt,
      })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .where(and(eq(links.companyId, companyId), inArray(links.sailingId, sailingIds), isNull(links.deletedAt), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .orderBy(asc(shipmentTable.jobNumber));
    // A typed name's screening is read by the name, from any of the company's shipments (Review money M2).
    const typed = await coLoadingPartyScreeningRepository.typedOf(rows, companyId);
    return rows.map((r) => (typed.has(r.shipmentId) ? { ...r, typed: typed.get(r.shipmentId) } : r));
  }

  /**
   * The sailing's live shipments as "Departed" weighs them (lib/coLoadingRoll departurePlan): each
   * one's mark in the box, the ATD it carries, the Master Job it is in and its people, who decide
   * whether the one setting the stage may change it. By job number.
   */
  async linksForDeparture(sailingId: string, companyId: string): Promise<DepartureLinkRow[]> {
    return db
      .select({
        id: shipmentTable.id,
        jobNumber: shipmentTable.jobNumber,
        status: shipmentTable.status,
        loadState: links.loadState,
        actualDeparture: shipmentTable.actualDeparture,
        masterJobId: shipmentTable.masterJobId,
        personInCharge: shipmentTable.personInCharge,
        holidayCover: shipmentTable.holidayCover,
      })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), isNull(links.deletedAt), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .orderBy(asc(shipmentTable.jobNumber));
  }

  /**
   * The sailing's live shipments with the facts a sailing shares with them: vessel, voyage, dates
   * and ports - and their people, whose rule a roll holds them to (Test Council S1-04). By job number.
   */
  async shipmentFacts(sailingId: string, companyId: string) {
    return db
      .select({
        id: shipmentTable.id,
        jobNumber: shipmentTable.jobNumber,
        status: shipmentTable.status,
        masterJobId: shipmentTable.masterJobId,
        vessel: shipmentTable.vessel,
        voyage: shipmentTable.voyage,
        estimatedDeparture: shipmentTable.estimatedDeparture,
        estimatedArrival: shipmentTable.estimatedArrival,
        closingDate: shipmentTable.closingDate,
        actualDeparture: shipmentTable.actualDeparture,
        pol: shipmentTable.pol,
        pod: shipmentTable.pod,
        loadState: links.loadState,
        personInCharge: shipmentTable.personInCharge,
        holidayCover: shipmentTable.holidayCover,
      })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), isNull(links.deletedAt), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .orderBy(asc(shipmentTable.jobNumber));
  }
}
