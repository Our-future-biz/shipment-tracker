// The "Remeasurement" notice for the customer (Owl Council 2, S5): declared against measured,
// figure by figure, as plain text to copy into an e-mail. Nothing is sent from here.

export interface NoticeFigures {
  colli: number;
  weightKg: number;
  volumeCbm: number;
}

const num = (v: number, digits: number) => v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const signed = (d: number, digits: number) => `${d > 0 ? "+" : "−"}${num(Math.abs(d), digits)}`;
/** The larger of m³ and tonnes: what LCL freight is charged by. */
export const chargeableWm = (f: NoticeFigures) => Math.max(f.volumeCbm, f.weightKg / 1000);

function line(label: string, declared: number, measured: number, digits: number, unit: string): string | null {
  // A figure neither side has is left out; one only the warehouse has is new.
  if (!(declared > 0) && !(measured > 0)) return null;
  const u = unit ? ` ${unit}` : "";
  if (!(declared > 0)) return `${label}: declared —, measured ${num(measured, digits)}${u}`;
  if (!(measured > 0)) return `${label}: declared ${num(declared, digits)}${u}, measured —`;
  const d = measured - declared;
  const diff = Math.abs(d) < 10 ** -digits / 2 ? "no difference" : `${signed(d, digits)}${u}`;
  return `${label}: declared ${num(declared, digits)}${u}, measured ${num(measured, digits)}${u} (${diff})`;
}

export interface CustomerNoticeInput {
  /** The job number or the customer's own reference. */
  reference: string;
  declared: NoticeFigures;
  measured: NoticeFigures;
  /** The day the warehouse told Operations, as the app writes dates. */
  measuredOn?: string;
}

export function remeasureCustomerNotice(input: CustomerNoticeInput): string {
  const { declared: a, measured: b } = input;
  return [
    `Remeasurement notice${input.reference.trim() ? ` — ${input.reference.trim()}` : ""}`,
    "",
    `Our warehouse has measured your cargo${input.measuredOn ? ` (${input.measuredOn})` : ""}. The measured figures differ from the declared ones:`,
    "",
    line("Colli", a.colli, b.colli, 0, ""),
    line("Gross weight", a.weightKg, b.weightKg, 1, "kg"),
    line("Volume", a.volumeCbm, b.volumeCbm, 3, "CBM"),
    line("Chargeable W/M", chargeableWm(a), chargeableWm(b), 3, ""),
    "",
    "Charges calculated by weight or measure are based on the measured figures. A proof sheet with the measurements is available on request.",
  ]
    .filter((l): l is string => l !== null)
    .join("\n");
}
