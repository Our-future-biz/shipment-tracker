import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { gateExceptionRepository } from "../repositories/gateException.repository";
import { reweighRepository } from "../repositories/reweigh.repository";
import { warehouseSectionRepository } from "../repositories/warehouseSection.repository";
import { warehouseSwitchService } from "../services/warehouseSwitch.service";
import { settingsService } from "../services/settings.service";
import { movementStorage } from "../services/storage";
import { remeasureTotals } from "../services/remeasure";
import { warehouseStates, type ShipmentWarehouseState, type StateExtras } from "../services/warehouseState";
import { pickupCollection, readyForPickup } from "../services/pickupReady";
import { pickupPayment } from "../services/pickupPayment.service";
import { readPickup } from "../services/pickupPin";
import { fromTrip } from "../services/tripSource";
import { houseContexts, isExportContainer } from "../services/houses";

interface WarehouseStatesRequest {
  /** The shipments asked about; ids that are not uuids are left out. */
  shipmentIds: string[] & MaxLen<2000>;
  /**
   * Also ask the release's prepayment stop for each shipment the lines call ready for pick-up (Test
   * Council S5-01): one call to Invoicing per such shipment, so only a caller asking about one or a
   * few sets it (the customer's page). Left out, `payment` answers "not_asked".
   */
  checkPayment?: boolean;
}

interface WarehouseStatesResponse {
  /** One line per shipment that has a live gate record; the others have none. */
  states: ShipmentWarehouseState[];
  /** The company works in Warehouse Concept (switched, and its cut-over day has come): only then is this its real warehouse. */
  switched: boolean;
  /** The company's tolerance on weight and volume, in percent (a remeasurement beyond it is a variance). */
  tolerancePct: number;
}

// Internal API of the warehouse for Co-Loading and the job's Costs (Owl Council 2, T14 / F4 / F7):
// where each shipment's cargo stands - expected, at the gate, received, short, released - what the
// warehouse measured, and storage past free time, read from its live gate record.
// READ ONLY. The company is the caller's, never the request's.
export const _internalWarehouseStates = api(
  { expose: false, auth: true, method: "POST", path: "/internal/warehouse-concept/states" },
  async ({ shipmentIds, checkPayment }: WarehouseStatesRequest): Promise<WarehouseStatesResponse> => {
    const { companyID } = getAuthData()!;
    const [rows, switched, settings] = await Promise.all([
      gateMovementRepository.listForShipments(shipmentIds, companyID),
      warehouseSwitchService.switched(companyID),
      settingsService.effective(companyID).catch(() => null),
    ]);
    const ids = rows.map((r) => r.id);
    const [exceptions, reweighs, sections, pickups, houses] = await Promise.all([
      gateExceptionRepository.listForMovements(ids, companyID),
      reweighRepository.listForMovements(ids, companyID),
      warehouseSectionRepository.listForTaskIds(companyID, "job", rows.map((r) => r.warehouseTaskId).filter((x): x is string => !!x)),
      // Who collects (S5-02) is said on the shipment's Pick-up section; the box a house is in (S5-05) by its container link.
      warehouseSectionRepository.findPickupForShipments([...new Set(rows.map((r) => r.shipmentId).filter((x): x is string => !!x))], companyID),
      houseContexts(ids, companyID),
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
    // The money, only where asked and only for cargo the lines call ready (S5-01): the newest record of each shipment decides, as below.
    // (A company not switched yet is never told "ready", so nothing is asked of Invoicing for it.)
    if (checkPayment && switched) {
      const newest = new Map<string, (typeof rows)[number]>();
      for (const r of rows) if (r.shipmentId && (!newest.has(r.shipmentId) || newest.get(r.shipmentId)!.createdAt < r.createdAt)) newest.set(r.shipmentId, r);
      for (const r of newest.values()) {
        if (!readyForPickup({ ...r, gateOut: r.gateOut ?? null })) continue;
        const x = extras.get(r.id);
        if (x) x.payment = await pickupPayment({ id: r.id, shipmentId: r.shipmentId!, companyId: companyID });
      }
    }
    return {
      states: warehouseStates(rows.map((r) => ({ ...r, ref: r.positionRef || r.gateRef })), short, extras),
      switched,
      tolerancePct: settings?.tolerancePct ?? 5,
    };
  },
);
