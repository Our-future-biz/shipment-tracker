// Where a linked shipment's cargo stands in our own warehouse (Owl Council 2, T14): a read-only
// column on a sailing's Linked shipments, from the warehouse's own gate records. The server's rule is
// warehouseConcept/services/warehouseState.ts; this is how the column words it.

export type WarehouseState = "expected" | "at_gate" | "received" | "ready" | "short" | "released";

export interface ShipmentWarehouseState {
  shipmentId: string;
  state: string;
  movementId: string;
  ref: string;
  at: string | null;
  shortColli: number;
  /** Received: what the pick-up still waits for (Owl Council 2, S9). */
  waitingFor?: string[];
  more: number;
  measured?: {
    weighedKg: number | null;
    weighedVariancePct: number | null;
    weighedFlagged: boolean;
    remeasured: { colli: number; kg: number; cbm: number } | null;
  };
  storage?: { chargeableDays: number; estimatedCzk: number } | null;
}

export const WAREHOUSE_STATE_LABEL: Record<WarehouseState, string> = {
  expected: "Expected",
  at_gate: "At the gate",
  received: "Received",
  ready: "Ready for pick-up",
  short: "Short",
  released: "Released",
};
export const WAREHOUSE_STATE_TONE: Record<WarehouseState, "slate" | "amber" | "green" | "red" | "indigo"> = {
  expected: "slate",
  at_gate: "amber",
  received: "green",
  ready: "green",
  short: "red",
  released: "indigo",
};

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
  // Received and not ready yet: what the pick-up waits for (Owl Council 2, S9).
  const waiting = s.state === "received" && (s.waitingFor ?? []).length > 0 ? ` · waiting for ${s.waitingFor!.join(", ")} before pick-up` : "";
  return `Warehouse position ${s.ref}: ${warehouseStateWords(s).toLowerCase()}${since}${waiting}${more}. Read from the warehouse; nothing is changed from here.`;
}

// ---- what the warehouse measured, beside what was declared (Owl Council 2, F4) --------------------
// The co-loader bills us on measured W/M: under-declared cargo is pure leak. The sailing shows the
// re-weigh and the remeasured volume beside the declared figures, marked beyond the tolerance.

const pct = (p: number) => `${p >= 0 ? "+" : "−"}${Math.abs(p * 100).toFixed(1)} %`;
const kg = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 1 })} kg`;
const cbm = (n: number) => `${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 3 })} cbm`;

export interface MeasuredLine {
  text: string;
  /** Beyond the tolerance of the declared figure. */
  over: boolean;
}

/** The warehouse's measured figures in words, against the declared ones (each figure 0 = not declared). */
export function measuredLines(s: Pick<ShipmentWarehouseState, "measured">, declared: { weightKg: number; volumeCbm: number }, tolerancePct: number): MeasuredLine[] {
  const m = s.measured;
  if (!m) return [];
  const out: MeasuredLine[] = [];
  if (m.weighedKg !== null && m.weighedKg > 0) {
    out.push({ text: `Weighed ${kg(m.weighedKg)}${m.weighedVariancePct !== null ? ` (${pct(m.weighedVariancePct)})` : ""}`, over: m.weighedFlagged });
  }
  const r = m.remeasured;
  if (r && r.cbm > 0) {
    const p = declared.volumeCbm > 0 ? (r.cbm - declared.volumeCbm) / declared.volumeCbm : null;
    out.push({ text: `Measured ${cbm(r.cbm)}${p !== null ? ` (${pct(p)})` : ""}`, over: p !== null && Math.abs(p) > tolerancePct / 100 + 1e-9 });
  }
  return out;
}

/** Storage past free time while the cargo is still here (F7): billed unless we rolled it ourselves. */
export const storageWords = (s: Pick<ShipmentWarehouseState, "storage">): string | null =>
  s.storage ? `Storage ${s.storage.chargeableDays} day${s.storage.chargeableDays === 1 ? "" : "s"} past free time (est. CZK ${s.storage.estimatedCzk.toLocaleString("en-GB")})` : null;
