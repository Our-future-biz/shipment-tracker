import { pickupWaitingFor, receivedWhen, withPayment, type PickupCollection, type PickupPayment, type PickupReadyInput } from "./pickupReady";

// Where a shipment's cargo stands in the warehouse, in one word (Owl Council 2, T14: the smallest
// sound seam between Co-Loading and the warehouse is read-only, through the shipment). A sailing's
// Linked shipments show it beside each house; nothing is written either way. Pure.

/** Written out (not derived): the type is part of an API answer, which Encore reads. */
export type WarehouseState = "expected" | "at_gate" | "received" | "ready" | "short" | "released";

export const WAREHOUSE_STATE_LABEL: Record<WarehouseState, string> = {
  expected: "Expected",
  at_gate: "At the gate",
  received: "Received",
  ready: "Ready for pick-up",
  short: "Short",
  released: "Released",
};

export interface StateRecord extends Partial<Omit<PickupReadyInput, "gateIn" | "receivedAt" | "expReceipt" | "impRelease" | "leftAt">> {
  id: string;
  /** The position's reference (WCZ...), else the gate reference. */
  ref: string;
  gateIn: Date | null;
  expReceipt: Date | null;
  receivedAt: Date | null;
  impRelease: Date | null;
  leftAt: Date | null;
  createdAt: Date;
}

export interface ShipmentWarehouseState {
  shipmentId: string;
  state: WarehouseState;
  /** The gate record it is read from. */
  movementId: string;
  ref: string;
  /** When it got there: the release, the receipt or the gate-in; null while only expected. */
  at: string | null;
  /** Short: the colli short, added up over its open Short exceptions (0 when none is counted). */
  shortColli: number;
  /**
   * Received: what the pick-up still waits for, by the release lines' names (Owl Council 2, S9); []
   * once it is ready for pick-up, and for every other state.
   */
  waitingFor: string[];
  /** The shipment has more live gate records than this one. */
  more: number;
  /**
   * What the warehouse measured (Owl Council 2, F4: the co-loader bills on measured W/M): the latest
   * re-weigh, with whether it is beyond the tolerance of the declared weight, and the saved
   * remeasured lines' totals; null for a figure not measured.
   */
  measured: {
    weighedKg: number | null;
    weighedVariancePct: number | null;
    weighedFlagged: boolean;
    remeasured: { colli: number; kg: number; cbm: number } | null;
  };
  /**
   * Storage past free time while the cargo is still here (F7: a house rolled twice left with weeks of
   * storage unbilled); null within free time, or once it has left.
   */
  storage: { chargeableDays: number; estimatedCzk: number } | null;
  /**
   * Who collects the cargo (Test Council S5-02): the customer, we deliver it (said on the shipment's
   * Pick-up section, or a Trucking trip takes it), or not said yet.
   */
  collection: "customer" | "us" | "unknown";
  /**
   * The release's prepayment stop for cargo the lines call ready (Test Council S5-01): "not_asked"
   * unless the caller asked for it (one call to Invoicing per shipment) - "ready" then stands on the
   * lines alone. Held or unchecked, the state is "received" and `waitingFor` names the payment.
   */
  payment: "clear" | "held" | "unchecked" | "not_asked";
  /**
   * The export container at the hub this cargo is planned or stuffed in, while that container has
   * not gone out (Test Council S5-05: a roll must not leave it there unseen); null when in none.
   */
  box: { number: string; stuffed: boolean } | null;
  /**
   * Export cargo that is at the hub and has not left it (Test Council S5-06: "it was loaded" is not
   * said over it). False for import cargo, for cargo not arrived yet and for cargo that left.
   */
  stillAtHub: boolean;
  /** Part of the cargo is still to come: another live gate record of the shipment is only expected, while this one has come in. */
  partExpected: boolean;
}

/** What else is known of a gate record, for its shipment's line. */
export interface StateExtras {
  reweigh: { weighedKg: number; variancePct: number | null; flagged: boolean } | null;
  remeasured: { colli: number; kg: number; cbm: number } | null;
  storage: { started: boolean; stopped: boolean; chargeableDays: number; estimatedCzk: number };
  collection?: PickupCollection;
  payment?: PickupPayment | null;
  box?: { number: string; stuffed: boolean } | null;
}

/** What the pick-up waits for, read from the record's release lines; null where the record carries none to read. */
const waitingOf = (m: StateRecord): string[] | null =>
  m.releaseGates && m.status !== undefined && m.overridden !== undefined ? pickupWaitingFor({ ...m, releaseGates: m.releaseGates, status: m.status, overridden: m.overridden, gateOut: m.gateOut ?? null }) : null;

const stateOf = (m: StateRecord, shortOpen: boolean): { state: WarehouseState; at: Date | null; waitingFor: string[] } => {
  const left = m.impRelease ?? m.leftAt;
  if (left) return { state: "released", at: left, waitingFor: [] };
  const received = receivedWhen(m);
  // Short is cargo that came in part: said while the Short exception is open, once anything of it is in.
  if (shortOpen && (received || m.gateIn)) return { state: "short", at: received ?? m.gateIn, waitingFor: [] };
  if (received) {
    // Ready for pick-up (S9): every release line clear but the driver's PIN.
    const waiting = waitingOf(m);
    return waiting && waiting.length === 0 ? { state: "ready", at: received, waitingFor: [] } : { state: "received", at: received, waitingFor: waiting ?? [] };
  }
  if (m.gateIn) return { state: "at_gate", at: m.gateIn, waitingFor: [] };
  return { state: "expected", at: null, waitingFor: [] };
};

/**
 * The state of each shipment that has a live gate record: its newest record's, with how many more
 * it has. `short`: per gate record, the colli of its open Short exceptions.
 */
export function warehouseStates(
  records: readonly (StateRecord & { shipmentId: string | null })[],
  short: ReadonlyMap<string, number>,
  extras: ReadonlyMap<string, StateExtras> = new Map(),
): ShipmentWarehouseState[] {
  const byShipment = new Map<string, (StateRecord & { shipmentId: string | null })[]>();
  for (const r of records) {
    if (!r.shipmentId) continue;
    byShipment.set(r.shipmentId, [...(byShipment.get(r.shipmentId) ?? []), r]);
  }
  return [...byShipment].map(([shipmentId, own]) => {
    const m = [...own].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]!;
    const x = extras.get(m.id);
    const lines = stateOf(m, short.has(m.id));
    // Ready by the lines, but the release's prepayment stop would hold it or could not be asked (S5-01): not ready.
    const paid = lines.state === "ready" ? withPayment([], x?.payment ?? null)! : [];
    const { state, at, waitingFor } = paid.length ? { ...lines, state: "received" as const, waitingFor: paid } : lines;
    // The box and "still at the hub" are asked of EVERY live record of the shipment, not only the newest (Review 5,
    // M1): cargo that came in two deliveries has two records - part 1 stuffed in the old box while part 2 is in none,
    // or part 1 kept behind while part 2 left. Either part decides: a roll must see the box, Departed the cargo left behind.
    const parts = own.map((r) => ({ r, s: stateOf(r, short.has(r.id)).state }));
    const boxes = parts.flatMap(({ r, s }) => (s !== "released" && extras.get(r.id)?.box ? [extras.get(r.id)!.box!] : []));
    const box = boxes.find((b) => b.stuffed) ?? boxes[0] ?? null;
    const stillAtHub = parts.some(({ r, s }) => r.handling === "Export" && (s === "at_gate" || s === "received" || s === "short" || s === "ready"));
    const storing = x && x.storage.started && !x.storage.stopped && x.storage.chargeableDays > 0 && state !== "released";
    return {
      shipmentId,
      state,
      movementId: m.id,
      ref: m.ref,
      at: at ? at.toISOString() : null,
      shortColli: state === "short" ? (short.get(m.id) ?? 0) : 0,
      waitingFor,
      more: own.length - 1,
      measured: {
        weighedKg: x?.reweigh?.weighedKg ?? null,
        weighedVariancePct: x?.reweigh?.variancePct ?? null,
        weighedFlagged: x?.reweigh?.flagged ?? false,
        remeasured: x?.remeasured ?? null,
      },
      storage: storing ? { chargeableDays: x.storage.chargeableDays, estimatedCzk: x.storage.estimatedCzk } : null,
      collection: x?.collection ?? "unknown",
      payment: lines.state === "ready" ? (x?.payment ?? "not_asked") : "not_asked",
      box,
      stillAtHub,
      partExpected: state !== "expected" && parts.some((p) => p.s === "expected"),
    };
  });
}
