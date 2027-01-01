// Where a linked shipment's cargo stands in our own warehouse (Owl Council 2, T14): a read-only
// column on a sailing's Linked shipments, from the warehouse's own gate records. The server's rule is
// warehouse/services/warehouseState.ts; this is how the column words it.

import { fmtMoney } from "@/lib/money";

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
  /** The export container at the hub the cargo is planned or stuffed in, while it has not gone out (Test Council S5-05). */
  box?: { number: string; stuffed: boolean } | null;
  /** Part of the cargo is still to come in: another warehouse record of it is only expected, so it is not all in the hub yet. */
  partExpected?: boolean;
  /** Ready by the release lines: whether the prepayment stop was asked - "not_asked" on this list (S5-01). */
  payment?: string;
  /** Who collects the cargo: customer | us | unknown (S5-02). */
  collection?: string;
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

/**
 * The mark's words: "Short · 2 colli" for a counted shortage, else the state - and, of cargo still in:
 * - "Stuffed in MSCU6119027" / "Planned in MSCU6119027" for a house in an export box at the hub (Test
 *   Council S5-05: a stuffed house showed only "Received", so a roll left it in the old box unseen);
 * - "Received · payment not checked" where the release lines are clear but this list did not ask the
 *   prepayment stop (S5-01: "Ready for pick-up" was said over an unpaid prepayment job);
 * - "Received · a part still to come" for cargo in two deliveries of which one is in: its mark stays Booked until both are.
 */
export function warehouseStateWords(s: Pick<ShipmentWarehouseState, "state" | "shortColli"> & Pick<Partial<ShipmentWarehouseState>, "box" | "payment" | "partExpected">): string {
  const { partExpected, ...here } = s;
  if (partExpected) return `${warehouseStateWords(here)} · a part still to come`;
  if (!isWarehouseState(s.state)) return s.state;
  if (s.box && s.state !== "released" && s.state !== "expected") return `${s.box.stuffed ? "Stuffed" : "Planned"} in ${s.box.number}`;
  if (s.state === "ready" && s.payment === "not_asked") return "Received · payment not checked";
  return s.state === "short" && s.shortColli > 0 ? `Short · ${s.shortColli} colli` : WAREHOUSE_STATE_LABEL[s.state];
}

/** What the mark says on hover: the warehouse position, since when, and whether the shipment has more records. */
export function warehouseStateHint(s: ShipmentWarehouseState, when: (iso: string) => string): string {
  const since = s.at ? ` since ${when(s.at)}` : "";
  const more = s.more > 0 ? ` · ${s.more} more warehouse record${s.more === 1 ? "" : "s"} of this shipment` : "";
  // Received and not ready yet: what the pick-up waits for (Owl Council 2, S9).
  const waiting = s.state === "received" && (s.waitingFor ?? []).length > 0 ? ` · waiting for ${s.waitingFor!.join(", ")} before pick-up` : "";
  // In a box at the hub (S5-05): a roll or a removal is refused while it is stuffed there.
  const box = s.box && s.state !== "released" ? ` · ${s.box.stuffed ? "stuffed in" : "on the stuffing plan of"} container ${s.box.number}${s.box.stuffed ? " - it leaves in that box: take it out there before it is rolled or taken off the sailing" : ""}` : "";
  // Every release line is clear; the money is asked when the record is opened and at the release (S5-01), and who collects is said on the shipment (S5-02).
  const pickup =
    s.state === "ready"
      ? ` · every release line is clear${s.payment === "not_asked" ? "; whether a prepayment job is paid is checked on the warehouse record and at the release" : ""}${s.collection === "us" ? "; we deliver it" : s.collection === "unknown" ? "; nobody said yet who collects it" : ""}`
      : "";
  // Only the first letter is lowered: a container number in the words keeps its capitals.
  const words = warehouseStateWords(s);
  return `Warehouse position ${s.ref}: ${words.charAt(0).toLowerCase()}${words.slice(1)}${since}${waiting}${box}${pickup}${more}. Read from the warehouse; nothing is changed from here.`;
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
  /** Why it is marked, on hover; none when it is not. */
  hint?: string;
}

const BILLED = "off the declared figure — the co-loader bills what was measured";

/**
 * The warehouse's measured figures in words, against the declared ones (each figure 0 = not declared). A re-weigh stands
 * as the warehouse judged it that day, by that day's tolerance, which may be another by now and is not named. Once the
 * shipment's Total Weight (`totalKg`, what the warehouse compares with) is another than then, it is compared again here,
 * by today's tolerance; the warehouse's own record stays as it is.
 */
export function measuredLines(s: Pick<ShipmentWarehouseState, "measured">, declared: { weightKg: number; volumeCbm: number; totalKg?: number }, tolerancePct: number): MeasuredLine[] {
  const m = s.measured;
  if (!m) return [];
  const beyond = (p: number | null): Pick<MeasuredLine, "over" | "hint"> =>
    p !== null && Math.abs(p) > tolerancePct / 100 + 1e-9 ? { over: true, hint: `More than the warehouse's ${tolerancePct} % tolerance ${BILLED}` } : { over: false };
  const out: MeasuredLine[] = [];
  if (m.weighedKg !== null && m.weighedKg > 0) {
    const then = m.weighedVariancePct;
    const now = declared.totalKg ? (m.weighedKg - declared.totalKg) / declared.totalKg : null;
    // The stored difference is kept to 4 decimals: a smaller step is its rounding, no corrected weight.
    const corrected = now !== null && (then === null || Math.abs(now - then) > 1e-4);
    const p = corrected ? now : then;
    out.push({
      text: `Weighed ${kg(m.weighedKg)}${p !== null ? ` (${pct(p)})` : ""}`,
      ...(corrected ? beyond(now) : m.weighedFlagged ? { over: true, hint: `More than the warehouse's tolerance on the day it was weighed ${BILLED}` } : { over: false }),
    });
  }
  const r = m.remeasured;
  // Its measured weight, where no weighbridge figure stands above: a difference in the weight alone is marked too (COL-1067).
  if (r && r.kg > 0 && !(m.weighedKg !== null && m.weighedKg > 0)) {
    const p = declared.weightKg > 0 ? (r.kg - declared.weightKg) / declared.weightKg : null;
    out.push({ text: `Measured ${kg(r.kg)}${p !== null ? ` (${pct(p)})` : ""}`, ...beyond(p) });
  }
  if (r && r.cbm > 0) {
    const p = declared.volumeCbm > 0 ? (r.cbm - declared.volumeCbm) / declared.volumeCbm : null;
    out.push({ text: `Measured ${cbm(r.cbm)}${p !== null ? ` (${pct(p)})` : ""}`, ...beyond(p) });
  }
  return out;
}

/** Storage past free time while the cargo is still here (F7): billed unless we rolled it ourselves. */
export const storageWords = (s: Pick<ShipmentWarehouseState, "storage">): string | null =>
  s.storage ? `Storage ${s.storage.chargeableDays} day${s.storage.chargeableDays === 1 ? "" : "s"} past free time (est. ${fmtMoney(s.storage.estimatedCzk, "CZK")})` : null;
