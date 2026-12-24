import { inArray } from "drizzle-orm";
import { gateMovementRepository, hasStamp, type GateMovementRow } from "../repositories/gateMovement.repository";
import { shipmentOutboxRepository } from "../repositories/shipmentOutbox.repository";
import { gateEventOutboxRepository } from "../repositories/gateEventOutbox.repository";
import { gateExceptionRepository } from "../repositories/gateException.repository";
import { settingsRepository } from "../repositories/settings.repository";
import { containerRepository } from "../repositories/warehouseRecords.repository";
import { gateEventOutboxTable } from "../schemas/gateEventOutbox.schema";
import type { CockpitDelivery, WarehouseManagersCockpit } from "../interfaces/cockpit.interfaces";
import type { GateMovementItem } from "../interfaces/gate.interfaces";
import type { StorageSummary, WarehouseContainerItem } from "../interfaces/records.interfaces";
import { containerService } from "./container.service";
import { gateMovementService } from "./gateMovement.service";
import { buildCockpit } from "./managersCockpit";
import { movementStorage } from "./storage";
import { GATE_EVENT_WHAT } from "./gateEvents.service";
import { SENDING_STALE_MS } from "./emailSupplier.service";
import { BONDED_DOCUMENT_DAYS, FLOOR_WRITE_LOST_DAYS, RELEASED_CHARGEABLE_DAYS, STALE_PENDING_MINUTES, SUPPLIER_EMAIL_DAYS } from "./cockpitThresholds";
import { correctionNeeded, FLOOR_WRITE_LOST_EVENT } from "./correction";
import { warehouseStockService } from "./warehouseStock.service";
import { departureDocument, isBareDischargeHow, leftPhysically } from "./warehouseStockPlan";

const DAY = 86_400_000;

// The managers' cockpit (Warehouse → Managers): reads what the rules in managersCockpit.ts
// need, one query after another so a page polled every minute holds few connections at once.
// Only the records that still matter get their related rows read: the open ones (not released,
// not left), those owing their shipment an update or Trucking an event, those with an exception
// still open, a deleted shipment or a recent correction to make, and those released in the last
// days (storage left unsettled). The others count only in the audit line and the storage summary,
// which read the record itself.

// The time is within the last `days` days.
const within = (at: Date | string | null | undefined, days: number, now: Date) => {
  const t = at ? new Date(at).getTime() : NaN;
  return !Number.isNaN(t) && t >= now.getTime() - days * DAY;
};

/** The gate records the cockpit judges, and what their neighbours know about them. */
export interface RecordFacts {
  /** Every live record read: the company's, or those of the shipments asked for. */
  rows: GateMovementRow[];
  /** Of them, the records that still matter, as the Gate Log returns them. */
  items: GateMovementItem[];
  /** Gate record id → the events for Trucking it failed to send for good. */
  truckingNotSent: Map<string, string[]>;
  /** Gate record id → the customs regime it left under with no MRN or customs document. */
  leftWithoutDocument: Map<string, string>;
}

/** The containers not gone out yet, and (for a scoped read) which gate records each is linked to. */
export interface ContainerFacts {
  items: WarehouseContainerItem[];
  /** Container id → the gate record ids it is linked to (its houses, or the legacy one-position link). */
  movementIds: Map<string, string[]>;
}

class ManagersCockpitService {
  async cockpit(companyId: string, now = new Date()): Promise<WarehouseManagersCockpit> {
    const { rows, items, truckingNotSent, leftWithoutDocument } = await this.recordFacts(companyId, now);
    const { items: containers } = await this.containerFacts(companyId, now);

    const archived = await gateMovementRepository.listArchived(companyId);
    const shipmentUpdates = await shipmentOutboxRepository.health(companyId);
    const delivery = await this.delivery(companyId, now);

    // Cargo in the warehouse now, with the same clock and the same records as Reports.
    const running = rows.map((m) => movementStorage(m, now)).filter((s) => s.started && !s.stopped);
    const storage: StorageSummary = {
      inWarehouse: running.length,
      expiring: running.filter((s) => s.state === "Expiring").length,
      chargeable: running.filter((s) => s.state === "Chargeable").length,
      estimatedCzk: running.reduce((a, s) => a + s.estimatedCzk, 0),
    };

    return buildCockpit({
      items,
      containers,
      history: rows.map((m) => ({ events: m.events })),
      archived: archived.map((m) => ({ archivedAt: m.deletedAt ? m.deletedAt.toISOString() : null, stamped: hasStamp(m) })),
      shipmentUpdates,
      storage,
      truckingNotSent,
      leftWithoutDocument,
      delivery,
      now,
    });
  }

  /**
   * The records the cockpit judges and what it needs to judge them — shared by the cockpit (every
   * live record of the company) and the operations facts Shipments → Managers asks for
   * (`shipmentIds`: only the live records of those shipments), so a position reads the same on both
   * pages. The side reads are narrowed to those records then; the bonded register is read whole
   * either way (its closed entries are cut at a limit, so a narrowed read could see other ones).
   */
  async recordFacts(companyId: string, now: Date, scope?: { shipmentIds: string[] }): Promise<RecordFacts> {
    // Every live record (a full read, kept): which records still matter is judged below by rules
    // (stamps, holds, owed updates, recent events) the cockpit applies to each of them.
    const rows = scope ? await gateMovementRepository.listForShipments(scope.shipmentIds, companyId) : await gateMovementRepository.listAll(companyId);
    if (scope && !rows.length) return { rows, items: [], truckingNotSent: new Map(), leftWithoutDocument: new Map() };
    const ids = scope ? rows.map((m) => m.id) : undefined;
    const unsent = new Set(await shipmentOutboxRepository.unsentMovementIds(companyId, ids));
    const truckingFailed = await gateEventOutboxRepository.failedWhere(companyId, ids ? inArray(gateEventOutboxTable.movementId, ids) : undefined);
    const truckingNotSent = new Map<string, string[]>();
    for (const r of truckingFailed) truckingNotSent.set(r.movementId, [...(truckingNotSent.get(r.movementId) ?? []), GATE_EVENT_WHAT[r.event.kind] ?? r.event.kind]);
    const held = new Set(await gateExceptionRepository.openMovementIds(companyId, ids));
    const leftWithoutDocument = await this.leftWithoutDocument(companyId, now, rows);
    const matters = (m: GateMovementRow) =>
      (!m.impRelease && !m.leftAt) ||
      unsent.has(m.id) ||
      truckingNotSent.has(m.id) ||
      held.has(m.id) ||
      leftWithoutDocument.has(m.id) ||
      within(m.impRelease ?? m.leftAt, RELEASED_CHARGEABLE_DAYS, now) ||
      !!correctionNeeded(m.events) ||
      m.events.some((e) => e.kind === "shipmentDeleted" || (e.kind === FLOOR_WRITE_LOST_EVENT && within(e.at, FLOOR_WRITE_LOST_DAYS, now)));
    const matter = rows.filter(matters);
    const items = await gateMovementService.itemsFor(matter, companyId);
    return { rows, items, truckingNotSent, leftWithoutDocument };
  }

  /**
   * The containers not gone out yet: the company's latest (the cockpit), or with `movementIds`
   * those linked to these gate records (as a house, or the legacy way) — the operations facts.
   */
  async containerFacts(companyId: string, now: Date, movementIds?: string[]): Promise<ContainerFacts> {
    if (!movementIds) {
      const containerRows = (await containerRepository.listForCompany(companyId, 5000)).filter((c) => !c.gateOutAt);
      return { items: await containerService.items(containerRows, companyId, now), movementIds: new Map() };
    }
    const links = await containerRepository.listForMovements(movementIds, companyId);
    if (!links.length) return { items: [], movementIds: new Map() };
    const linked = new Map<string, string[]>();
    for (const l of links) linked.set(l.id, [...(linked.get(l.id) ?? []), l.movementId]);
    const containerRows = (await containerRepository.findByIds([...linked.keys()], companyId)).filter((c) => !c.gateOutAt);
    return { items: containerRows.length ? await containerService.items(containerRows, companyId, now) : [], movementIds: linked };
  }

  // Bonded entries whose goods left (WH release, or stuffed in a container that went out) under
  // temporary storage or T1 transit, discharged lately, with no MRN and no customs document: the
  // gate record id → the regime.
  // Goods that left under their own onward MRN did not leave without one, also where the entry was discharged
  // before its reference named it (N10).
  private async leftWithoutDocument(companyId: string, now: Date, rows: readonly GateMovementRow[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const documented = new Set(rows.filter((m) => departureDocument(m)).map((m) => m.id));
    for (const e of await warehouseStockService.listBonded(companyId)) {
      if (e.status !== "Discharged" || !e.movementId || !within(e.dischargedAt, BONDED_DOCUMENT_DAYS, now)) continue;
      if (documented.has(e.movementId)) continue;
      if (e.regime !== "Temporary storage" && e.regime !== "Transit T1") continue;
      if (e.mrn.trim() || (e.dischargeRef.trim() && !isBareDischargeHow(e.dischargeRef)) || !leftPhysically(e.discharge)) continue;
      out.set(e.movementId, e.regime);
    }
    return out;
  }

  // What the warehouse owes other systems and suppliers: updates and events waiting too long,
  // events for Trucking that failed for good, supplier e-mails that failed or never finished.
  private async delivery(companyId: string, now: Date): Promise<CockpitDelivery> {
    const shipments = await shipmentOutboxRepository.unsentHealth(STALE_PENDING_MINUTES, companyId);
    const trucking = await gateEventOutboxRepository.unsentHealth(STALE_PENDING_MINUTES, companyId);
    const attempts = await settingsRepository.latestAttemptsSince(companyId, new Date(now.getTime() - SUPPLIER_EMAIL_DAYS * DAY));
    const failedEmails = attempts.filter((a) => a.status === "failed" || (a.status === "sending" && now.getTime() - a.createdAt.getTime() > SENDING_STALE_MS));
    return {
      shipmentUpdatesWaiting: shipments.stalePending,
      truckingFailed: trucking.failed,
      truckingWaiting: trucking.stalePending,
      staleMinutes: STALE_PENDING_MINUTES,
      supplierEmailsFailed: new Set(failedEmails.map((a) => a.taskId)).size,
      supplierEmailDays: SUPPLIER_EMAIL_DAYS,
    };
  }
}

export const managersCockpitService = new ManagersCockpitService();
