// Where a linked shipment's cargo stands in our own warehouse (Owl Council 2, T14): a read-only
// column on a sailing's Linked shipments, from the warehouse's own gate records. The server's rule is
// warehouseConcept/services/warehouseState.ts; this is how the column words it.

export type WarehouseState = "expected" | "at_gate" | "received" | "short" | "released";

export interface ShipmentWarehouseState {
  shipmentId: string;
  state: string;
  movementId: string;
  ref: string;
  at: string | null;
  shortColli: number;
  more: number;
}

export const WAREHOUSE_STATE_LABEL: Record<WarehouseState, string> = { expected: "Expected", at_gate: "At the gate", received: "Received", short: "Short", released: "Released" };
export const WAREHOUSE_STATE_TONE: Record<WarehouseState, "slate" | "amber" | "green" | "red" | "indigo"> = { expected: "slate", at_gate: "amber", received: "green", short: "red", released: "indigo" };

export const isWarehouseState = (s: string): s is WarehouseState => Object.hasOwn(WAREHOUSE_STATE_LABEL, s);

/** The mark's words: "Short · 2 colli" for a counted shortage, else the state. */
export function warehouseStateWords(s: Pick<ShipmentWarehouseState, "state" | "shortColli">): string {
  if (!isWarehouseState(s.state)) return s.state;
  return s.state === "short" && s.shortColli > 0 ? `Short · ${s.shortColli} colli` : WAREHOUSE_STATE_LABEL[s.state];
}

/** What the mark says on hover: the warehouse position, since when, and whether the shipment has more records. */
export function warehouseStateHint(s: ShipmentWarehouseState, when: (iso: string) => string): string {
  const since = s.at ? ` since ${when(s.at)}` : "";
  const more = s.more > 0 ? ` · ${s.more} more warehouse record${s.more === 1 ? "" : "s"} of this shipment` : "";
  return `Warehouse position ${s.ref}: ${warehouseStateWords(s).toLowerCase()}${since}${more}. Read from the warehouse; nothing is changed from here.`;
}
