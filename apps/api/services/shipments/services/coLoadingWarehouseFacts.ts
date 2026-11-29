import log from "encore.dev/log";
import { warehouseConcept } from "~encore/clients";
import { seesConcepts } from "../../../lib/rbac";
import type { CoLoadingWarehouseState, WarehouseVgmBox } from "../interfaces/interfaces";
import type { WarehouseFact } from "../lib/coLoadingWarehouseRule";

/** The warehouse's tolerance on weight and volume, in percent, when it cannot be read: the warehouse's own default. */
export const DEFAULT_TOLERANCE_PCT = 5;

/**
 * Whether what the warehouse says is shown at all: the company works in Warehouse Concept, or the caller sees the
 * concept modules (a superadmin). Otherwise Warehouse Concept holds no real cargo of the company, and a state read from
 * it would be false news.
 */
export const warehouseShown = (switched: boolean, role: string): boolean => switched || seesConcepts(role);

/**
 * What the warehouse says of these shipments' cargo, for Co-Loading's own rules (Test Council S5-05,
 * S5-06) - read only, as the Warehouse column of Linked shipments reads it. Empty for a company that
 * does not work in Warehouse Concept (its records there are a prototype's: Co-Loading then behaves
 * exactly as before), and when the warehouse does not answer: a roll or a Departed step is never
 * failed because the warehouse could not be asked.
 */
export async function warehouseFactsOf(shipmentIds: readonly string[]): Promise<Map<string, WarehouseFact>> {
  const ids = [...new Set(shipmentIds)];
  if (ids.length === 0) return new Map();
  try {
    const { states, switched } = await warehouseConcept._internalWarehouseStates({ shipmentIds: ids });
    if (!switched) return new Map();
    return new Map(states.map((s) => [s.shipmentId, { shipmentId: s.shipmentId, ref: s.ref, box: s.box ?? null, stillAtHub: s.stillAtHub === true }]));
  } catch (err) {
    log.warn(err, "co-loading: the warehouse could not be asked about shipments before a roll or a departure");
    return new Map();
  }
}

/** Where each of these shipments' cargo stands in our own warehouse, for the Warehouse column; what is left out of it, and why, is `shown`. */
export interface WarehouseStatesRead {
  shown: boolean;
  /** One line per shipment that has a live gate record; none while not shown. */
  states: CoLoadingWarehouseState[];
  tolerancePct: number;
}

/**
 * The "Warehouse" column of a sailing's Linked shipments (Owl Council 2, T14), and a job's re-weigh notice: where each
 * shipment's cargo stands in our own warehouse. Read only. Shown by warehouseShown; the warehouse not answering leaves
 * the column out (`shown` false, logged) - it never fails the page.
 */
export async function warehouseStatesOf(shipmentIds: readonly string[], role: string): Promise<WarehouseStatesRead> {
  const ids = [...new Set(shipmentIds)];
  if (ids.length === 0) return { shown: false, states: [], tolerancePct: DEFAULT_TOLERANCE_PCT };
  try {
    const { states, switched, tolerancePct } = await warehouseConcept._internalWarehouseStates({ shipmentIds: ids });
    const shown = warehouseShown(switched, role);
    return {
      shown,
      states: shown
        ? states.map((s) => ({
            shipmentId: s.shipmentId,
            state: s.state,
            waitingFor: s.waitingFor ?? [],
            movementId: s.movementId,
            ref: s.ref,
            at: s.at,
            shortColli: s.shortColli,
            more: s.more,
            measured: s.measured,
            storage: s.storage,
            box: s.box ?? null,
            stillAtHub: s.stillAtHub === true,
            payment: s.payment,
            collection: s.collection,
          }))
        : [],
      tolerancePct,
    };
  } catch (err) {
    log.warn(err, "co-loading: the warehouse's states could not be read; the Warehouse column is left out");
    return { shown: false, states: [], tolerancePct: DEFAULT_TOLERANCE_PCT };
  }
}

/**
 * "VGM sent" on the sailing's Master Job card (Test Council S5-Q4, answer (b)): the export boxes the warehouse made
 * from this Master Job, with the VGM as sent there - the warehouse marks it on its own box, and the desk watches the VGM
 * closing on the card. Read only; shown as the Warehouse column is. The warehouse not answering leaves the line out
 * (`shown` false, logged) - it never fails the card.
 */
export async function warehouseVgmOf(masterJobId: string, role: string): Promise<{ shown: boolean; boxes: WarehouseVgmBox[] }> {
  try {
    const { boxes, switched } = await warehouseConcept._internalWarehouseBoxes({ masterJobIds: [masterJobId] });
    const shown = warehouseShown(switched, role);
    return { shown, boxes: shown ? boxes.map((b) => ({ number: b.number, vgmSent: b.vgmSent, sentDiffers: b.sentDiffers, gateOutAt: b.gateOutAt })) : [] };
  } catch (err) {
    log.warn(err, "co-loading: the warehouse's boxes of a master job could not be read; the VGM line is left out", { masterJobId });
    return { shown: false, boxes: [] };
  }
}
