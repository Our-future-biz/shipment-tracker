import log from "encore.dev/log";
import { warehouse } from "~encore/clients";
import type { CoLoadingWarehouseState, MasterJobWarehouseBox, WarehouseVgmBox } from "../interfaces/interfaces";
import type { WarehouseFact } from "../lib/coLoadingWarehouseRule";

/** The warehouse's tolerance on weight and volume, in percent, when it cannot be read: the warehouse's own default. */
export const DEFAULT_TOLERANCE_PCT = 5;

/**
 * What the warehouse says of these shipments' cargo, for Co-Loading's own rules (Test Council S5-05,
 * S5-06) - read only, as the Warehouse column of Linked shipments reads it. Empty when the warehouse
 * does not answer: a roll or a Departed step is never failed because the warehouse could not be asked.
 */
export async function warehouseFactsOf(shipmentIds: readonly string[]): Promise<Map<string, WarehouseFact>> {
  const ids = [...new Set(shipmentIds)];
  if (ids.length === 0) return new Map();
  try {
    const { states } = await warehouse._internalWarehouseStates({ shipmentIds: ids });
    return new Map(states.map((s) => [s.shipmentId, { shipmentId: s.shipmentId, ref: s.ref, box: s.box ?? null, stillAtHub: s.stillAtHub === true }]));
  } catch (err) {
    log.warn(err, "co-loading: the warehouse could not be asked about shipments before a roll or a departure");
    return new Map();
  }
}

/** Where each of these shipments' cargo stands in our own warehouse, for the Warehouse column; `shown` is false only when the warehouse did not answer. */
export interface WarehouseStatesRead {
  shown: boolean;
  /** One line per shipment that has a live gate record; none while not shown. */
  states: CoLoadingWarehouseState[];
  tolerancePct: number;
}

/**
 * The "Warehouse" column of a sailing's Linked shipments (Owl Council 2, T14), and a job's re-weigh notice: where each
 * shipment's cargo stands in our own warehouse. Read only. The warehouse not answering leaves
 * the column out (`shown` false, logged) - it never fails the page.
 */
export async function warehouseStatesOf(shipmentIds: readonly string[]): Promise<WarehouseStatesRead> {
  const ids = [...new Set(shipmentIds)];
  if (ids.length === 0) return { shown: false, states: [], tolerancePct: DEFAULT_TOLERANCE_PCT };
  try {
    const { states, tolerancePct } = await warehouse._internalWarehouseStates({ shipmentIds: ids });
    return {
      shown: true,
      states: states.map((s) => ({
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
        ...(s.partExpected ? { partExpected: true as const } : {}),
        payment: s.payment,
        collection: s.collection,
      })),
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
 * closing on the card. Read only. The warehouse not answering leaves the line out
 * (`shown` false, logged) - it never fails the card.
 */
export async function warehouseVgmOf(masterJobId: string): Promise<{ shown: boolean; boxes: WarehouseVgmBox[] }> {
  try {
    const { boxes } = await warehouse._internalWarehouseBoxes({ masterJobIds: [masterJobId] });
    return { shown: true, boxes: boxes.map((b) => ({ number: b.number, vgmSent: b.vgmSent, sentDiffers: b.sentDiffers, nowKg: b.nowKg, gateOutAt: b.gateOutAt })) };
  } catch (err) {
    log.warn(err, "co-loading: the warehouse's boxes of a master job could not be read; the VGM line is left out", { masterJobId });
    return { shown: false, boxes: [] };
  }
}

/**
 * The hub's state of the box, for the sailing's Master Job card (Council Outlay 19, W6): the containers the warehouse made
 * from this Master Job, with how many of their shipments are tallied or stuffed. Read only. Null when the warehouse did not
 * answer (logged), and when it has none of this direction: the card then says nothing of the hub.
 */
export async function hubBoxesOf(masterJobId: string, direction: string): Promise<MasterJobWarehouseBox[] | null> {
  try {
    const own = (await warehouse._internalMasterJobBoxesStanding({ masterJobId })).boxes.filter((b) => b.kind === direction);
    return own.length > 0 ? own : null;
  } catch (err) {
    log.warn(err, "co-loading: where a master job's containers stand in the warehouse could not be read; the card says nothing of the hub", { masterJobId });
    return null;
  }
}

/**
 * Whether our warehouse has stripped the import box made from this Master Job (Council Outlay 19, K3): as many containers as
 * the sailing has, each stripped, or gone out again with every house tallied. False when the warehouse did not answer: then nothing is offered.
 */
export async function boxStripped(masterJobId: string, containerCount: number): Promise<boolean> {
  try {
    const own = (await warehouse._internalMasterJobBoxesStanding({ masterJobId })).boxes.filter((b) => b.kind === "import");
    return own.length > 0 && own.length >= containerCount && own.every((b) => b.status === "Stripped" || (b.status === "Gone out" && b.houses > 0 && b.housesDone >= b.houses));
  } catch (err) {
    log.warn(err, "co-loading: where a sailing's containers stand in the warehouse could not be read; no stage is offered", { masterJobId });
    return false;
  }
}
