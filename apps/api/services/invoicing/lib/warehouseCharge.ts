// A warehouse charge accepted onto a job's Selling (Owl Council 2, F5). No chargeable warehouse work
// reached an invoice line: storage was display only, and the rest was billed by memory. Warehouse
// Warehouse proposes the lines of a job; Operations accept one, and it is written here as an ordinary
// selling line that keeps the charge it came from (sourceWarehouseRef), so it is never added twice.
// Pure, so the checks have their tests.

const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const REF = new RegExp(`^warehouse:${ID}:[a-z_]{2,30}$`);
const CURRENCY = /^[A-Z]{3}$/;
export const WAREHOUSE_CHARGE_MAX = 10_000_000;

export interface WarehouseChargeInput {
  /** "warehouse:<gate record id>:<charge>" */
  ref: string;
  /** Charge code */
  category: string;
  description: string;
  qty: number;
  /** Per unit, in `currency` */
  unitPrice: number;
  currency: string;
}

export interface WarehouseChargeValues {
  sourceWarehouseRef: string;
  category: string;
  description: string;
  qty: string;
  amount: string;
  currency: string;
}

/** The charge as its selling line is written, or why it is not taken. */
export function warehouseChargeValues(input: WarehouseChargeInput): { values: WarehouseChargeValues } | { refused: string } {
  const ref = (input.ref ?? "").trim().toLowerCase();
  if (!REF.test(ref)) return { refused: "The charge must name its warehouse record: warehouse:<id>:<charge>" };
  const currency = (input.currency ?? "").trim().toUpperCase();
  if (!CURRENCY.test(currency)) return { refused: "The currency must be a 3-letter code" };
  const num = (n: unknown) => typeof n === "number" && Number.isFinite(n);
  if (!num(input.qty) || input.qty <= 0 || input.qty > 100_000) return { refused: "The quantity must be above 0" };
  if (!num(input.unitPrice) || input.unitPrice < 0 || input.unitPrice > WAREHOUSE_CHARGE_MAX) return { refused: "Give the price per unit (0 or more)" };
  const description = (input.description ?? "").trim().slice(0, 500);
  if (!description) return { refused: "The charge needs a text" };
  return {
    values: {
      sourceWarehouseRef: ref,
      category: (input.category ?? "").trim(),
      description,
      qty: (Math.round(input.qty * 100) / 100).toFixed(2),
      amount: (Math.round(input.unitPrice * 100) / 100).toFixed(2),
      currency,
    },
  };
}
