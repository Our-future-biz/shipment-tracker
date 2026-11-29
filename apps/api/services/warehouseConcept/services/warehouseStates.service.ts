import log from "encore.dev/log";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { gateExceptionRepository } from "../repositories/gateException.repository";
import { reweighRepository } from "../repositories/reweigh.repository";
import { warehouseSectionRepository } from "../repositories/warehouseSection.repository";
import { warehouseSwitchService } from "./warehouseSwitch.service";
import { settingsService } from "./settings.service";
import { DEFAULT_TOLERANCE_PCT } from "./settingsRules";
import { movementStorage } from "./storage";
import { remeasureTotals } from "./remeasure";
import { warehouseStates, type ShipmentWarehouseState, type StateExtras } from "./warehouseState";
import { pickupCollection, readyForPickup } from "./pickupReady";
import { pickupPayment } from "./pickupPayment.service";
import { readPickup } from "./pickupPin";
import { fromTrip } from "./tripSource";
import { houseContexts, isExportContainer } from "./houses";

/** Where each shipment's cargo stands in the warehouse, for Co-Loading and the job's Costs. */
export interface WarehouseStatesAnswer {
  states: ShipmentWarehouseState[];
  /** The company works in Warehouse Concept (switched, and its cut-over day has come): only then is this its real warehouse. */
  switched: boolean;
  /** The company's tolerance on weight and volume, in percent. */
  tolerancePct: number;
}

/** The tolerance the company set; the default when its settings cannot be read (said in the log, never failing the read). */
async function tolerancePctOf(companyId: string): Promise<number> {
  try {
    return (await settingsService.effective(companyId)).tolerancePct;
  } catch (err) {
    log.warn(err, "warehouse states: the company's tolerance could not be read; the default is used", { companyId });
    return DEFAULT_TOLERANCE_PCT;
  }
}

class WarehouseStatesService {
  /**
   * Where each shipment's cargo stands - expected, at the gate, received, short, released - what the
   * warehouse measured, and storage past free time, read from its live gate record (Owl Council 2,
   * T14 / F4 / F7). `checkPayment`: also ask Invoicing the release's prepayment stop for each
   * shipment the lines call ready for pick-up (Test Council S5-01) - one call per such shipment, so
   * only a caller asking about one or a few sets it. Read only.
   */
  async forShipments(companyId: string, shipmentIds: string[], checkPayment = false): Promise<WarehouseStatesAnswer> {
    const [rows, switched, tolerancePct] = await Promise.all([gateMovementRepository.listForShipments(shipmentIds, companyId), warehouseSwitchService.switched(companyId), tolerancePctOf(companyId)]);
    const ids = rows.map((r) => r.id);
    const [exceptions, reweighs, sections, pickups, houses] = await Promise.all([
      gateExceptionRepository.listForMovements(ids, companyId),
      reweighRepository.listForMovements(ids, companyId),
      warehouseSectionRepository.listForTaskIds(companyId, "job", rows.map((r) => r.warehouseTaskId).filter((x): x is string => !!x)),
      // Who collects (S5-02) is said on the shipment's Pick-up section; the box a house is in (S5-05) by its container link.
      warehouseSectionRepository.findPickupForShipments([...new Set(rows.map((r) => r.shipmentId).filter((x): x is string => !!x))], companyId),
      houseContexts(ids, companyId),
    ]);
    const pickupOf = new Map(pickups.map((p) => [p.shipmentId, readPickup(p.data)]));
    const short = new Map<string, number>();
    for (const e of exceptions) if (e.type === "Short" && e.status === "open") short.set(e.movementId, (short.get(e.movementId) ?? 0) + (e.pieces || 0));
    const extras = new Map<string, StateExtras>();
    const now = new Date();
    for (const r of rows) {
      const rw = reweighs.find((x) => x.movementId === r.id);
      const data = sections.find((s) => s.taskId === r.warehouseTaskId)?.data as Record<string, unknown> | undefined;
      let remeasured: StateExtras["remeasured"] = null;
      try {
        const t = data?.remeasure_rows ? remeasureTotals(data.remeasure_rows) : null;
        if (t && (t.pieces > 0 || t.weightKg > 0 || t.cbm > 0)) remeasured = { colli: t.pieces, kg: t.weightKg, cbm: t.cbm };
      } catch {
        // Stored lines that cannot be read: no remeasurement is shown for the cargo, and the states still come.
        remeasured = null;
      }
      const s = movementStorage(r, now);
      const pickup = r.shipmentId ? pickupOf.get(r.shipmentId) : undefined;
      const house = houses.get(r.id);
      extras.set(r.id, {
        reweigh: rw ? { weighedKg: rw.weighedKg, variancePct: rw.variancePct, flagged: rw.flagged } : null,
        remeasured,
        storage: { started: s.started, stopped: s.stopped, chargeableDays: s.chargeableDays, estimatedCzk: s.estimatedCzk },
        collection: pickupCollection(pickup?.collection, (r.transportLegs ?? []).some((l) => l.leg === "OUT" && fromTrip(l)) || (pickup?.rows ?? []).some((x) => fromTrip(x))),
        // Planned or stuffed in an export box that has not gone out.
        box: house && isExportContainer(house.container) && !house.container.gateOutAt ? { number: house.container.number, stuffed: !!house.link.stuffedAt } : null,
      });
    }
    // The money, only where asked and only for cargo the lines call ready (S5-01): the newest record of each shipment decides, as warehouseStates does.
    // (A company not switched yet is never told "ready", so nothing is asked of Invoicing for it.)
    if (checkPayment && switched) {
      const newest = new Map<string, (typeof rows)[number]>();
      for (const r of rows) if (r.shipmentId && (!newest.has(r.shipmentId) || newest.get(r.shipmentId)!.createdAt < r.createdAt)) newest.set(r.shipmentId, r);
      for (const r of newest.values()) {
        if (!readyForPickup({ ...r, gateOut: r.gateOut ?? null })) continue;
        const x = extras.get(r.id);
        if (x) x.payment = await pickupPayment({ id: r.id, shipmentId: r.shipmentId!, companyId });
      }
    }
    return { states: warehouseStates(rows.map((r) => ({ ...r, ref: r.positionRef || r.gateRef })), short, extras), switched, tolerancePct };
  }
}

export const warehouseStatesService = new WarehouseStatesService();
