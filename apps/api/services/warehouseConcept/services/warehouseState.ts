// Where a shipment's cargo stands in the warehouse, in one word (Owl Council 2, T14: the smallest
// sound seam between Co-Loading and the warehouse is read-only, through the shipment). A sailing's
// Linked shipments show it beside each house; nothing is written either way. Pure.

/** Written out (not derived): the type is part of an API answer, which Encore reads. */
export type WarehouseState = "expected" | "at_gate" | "received" | "short" | "released";

export const WAREHOUSE_STATE_LABEL: Record<WarehouseState, string> = { expected: "Expected", at_gate: "At the gate", received: "Received", short: "Short", released: "Released" };

export interface StateRecord {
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
  /** The shipment has more live gate records than this one. */
  more: number;
}

const stateOf = (m: StateRecord, shortOpen: boolean): { state: WarehouseState; at: Date | null } => {
  const left = m.impRelease ?? m.leftAt;
  if (left) return { state: "released", at: left };
  const received = m.receivedAt ?? m.expReceipt;
  // Short is cargo that came in part: said while the Short exception is open, once anything of it is in.
  if (shortOpen && (received || m.gateIn)) return { state: "short", at: received ?? m.gateIn };
  if (received) return { state: "received", at: received };
  if (m.gateIn) return { state: "at_gate", at: m.gateIn };
  return { state: "expected", at: null };
};

/**
 * The state of each shipment that has a live gate record: its newest record's, with how many more
 * it has. `short`: per gate record, the colli of its open Short exceptions.
 */
export function warehouseStates(records: readonly (StateRecord & { shipmentId: string | null })[], short: ReadonlyMap<string, number>): ShipmentWarehouseState[] {
  const byShipment = new Map<string, (StateRecord & { shipmentId: string | null })[]>();
  for (const r of records) {
    if (!r.shipmentId) continue;
    byShipment.set(r.shipmentId, [...(byShipment.get(r.shipmentId) ?? []), r]);
  }
  return [...byShipment].map(([shipmentId, own]) => {
    const m = [...own].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]!;
    const { state, at } = stateOf(m, short.has(m.id));
    return { shipmentId, state, movementId: m.id, ref: m.ref, at: at ? at.toISOString() : null, shortColli: state === "short" ? (short.get(m.id) ?? 0) : 0, more: own.length - 1 };
  });
}
