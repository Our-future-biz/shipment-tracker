import { chargeLabel } from "../../../lib/chargeCodes";
import type { VatCode } from "../interfaces/interfaces";
import { isPrepaymentTerms } from "../../../lib/paymentTerms";
import { ROAD_DEPARTMENT, isDeliveryDated } from "../../../lib/deliveryDated";

/**
 * The invoice maths, done on the server from stored data only (never from numbers the
 * browser sends). Pure functions, so every rule is covered by unit tests.
 *
 *  - lines = selling rows ticked for Invoice, converted into the invoice currency by
 *    their own currency at the ČNB rate valid on the DUZP (CZK per 1 unit); a line in
 *    another currency than the invoice also gets the company ROE % (commercial rate)
 *  - the CZK tax amounts use the raw ČNB rate of the invoice currency on the DUZP
 *    (§4 odst. 8 ZDPH) — never the ROE-adjusted one
 *  - every line is rounded to 2 decimals; totals are sums of rounded lines
 *  - VAT is calculated per VAT rate from the base of that rate (§37 ZDPH), and the
 *    base and VAT are also shown in CZK for the tax authority
 */

// ── Money ─────────────────────────────────────────────────────────────────────

/** Rounds to 2 decimals, half away from zero, without binary noise (1.005 -> 1.01). */
export function round2(v: number): number {
  if (!Number.isFinite(v)) return 0;
  const scaled = Number((Math.abs(v) * 100).toPrecision(15));
  return (Math.sign(v) * Math.round(scaled)) / 100;
}

/** Numeric columns arrive as strings ("4999.50") or null. */
export function toNumber(v: string | number | null | undefined): number {
  if (v === null || v === undefined || v === "") return 0;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * The quantity of a cost / selling row: a blank quantity means 1 (a lump sum), but a 0 typed
 * on purpose stays 0 — that row then adds nothing, it is not billed as one unit.
 */
export function qtyOrOne(v: string | number | null | undefined): number {
  if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) return 1;
  return toNumber(v);
}

// ── VAT ───────────────────────────────────────────────────────────────────────

export type { VatCode };

export const VAT_CODES = ["S21", "Z69", "RC", "OUT", "NP"] as const satisfies readonly VatCode[];

export interface VatCodeInfo {
  code: VatCode;
  /** VAT rate in percent */
  rate: number;
  label: string;
  /** Wording printed on the invoice for the lines with this code (Czech / English). */
  legalText: string;
}

export const VAT_CODE_INFO: Record<VatCode, VatCodeInfo> = {
  S21: { code: "S21", rate: 21, label: "21 %", legalText: "" },
  Z69: {
    code: "Z69",
    rate: 0,
    label: "0 % §69",
    legalText: "Osvobozeno od daně dle §69 ZDPH (mezinárodní přeprava) / VAT exempt – international transport (§69)",
  },
  RC: {
    code: "RC",
    rate: 0,
    label: "Reverse charge",
    legalText: "Daň odvede zákazník / Reverse charge – VAT to be accounted for by the customer",
  },
  // A disbursement; for a customer outside the EU the invoice prints legalTextOf's wording instead.
  OUT: {
    code: "OUT",
    rate: 0,
    label: "Outside VAT",
    legalText: "Mimo předmět daně – přefakturace / Outside the scope of VAT – disbursement",
  },
  NP: { code: "NP", rate: 0, label: "Not VAT payer", legalText: "Nejsme plátci DPH / Not registered for VAT" },
};

export function isVatCode(v: unknown): v is VatCode {
  return typeof v === "string" && (VAT_CODES as readonly string[]).includes(v);
}

/** The EU member states (ISO 3166-1 alpha-2, Greece as GR). */
export const EU_COUNTRIES: ReadonlySet<string> = new Set([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE",
  "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
]);

/** A country as the VAT rules know it: Greece is written EL in VAT numbers, GR everywhere else. */
export function vatCountry(country: string | null | undefined): string {
  const c = (country ?? "").trim().toUpperCase();
  return c === "EL" ? "GR" : c;
}

/**
 * Whether a customer's seat is outside the EU's VAT territory (an ISO-2 country; Monaco counts
 * as France there, its companies have French VAT numbers). An unknown country is not outside.
 */
export function outsideEuVat(country: string | null | undefined): boolean {
  const c = vatCountry(country);
  return !!c && c !== "MC" && !EU_COUNTRIES.has(c);
}

/** What OUT says on an invoice for a customer outside the EU: a service supplied abroad, not a disbursement. */
const OUT_ABROAD_LEGAL_TEXT =
  "Místo plnění mimo tuzemsko, plnění mimo předmět daně v ČR (§9 odst. 1 ZDPH) / Place of supply outside the Czech Republic – outside the scope of Czech VAT";

/** The legal wording printed for the lines of a VAT code on an invoice for a customer with its seat in `customerCountry`. */
export function legalTextOf(code: VatCode, customerCountry: string | null | undefined): string {
  return code === "OUT" && outsideEuVat(customerCountry) ? OUT_ABROAD_LEGAL_TEXT : VAT_CODE_INFO[code].legalText;
}

/** The invoiced customer, as far as the VAT default goes: its country (ISO-2) and VAT number. */
export interface VatCustomer {
  country: string;
  dic: string;
}

/**
 * The VAT code of a line nobody picked one for, by the invoiced customer's country (owner
 * decision of 10 Nov 2026; the accountant is to confirm it):
 * - a customer outside the EU: outside the scope of Czech VAT - a service for a business is
 *   supplied where the customer has its seat (§9(1) ZDPH);
 * - a customer elsewhere in the EU with a VAT number: reverse charge;
 * - a Czech customer, or one whose country is not known (or an EU one without a VAT number): by
 *   the job - import and export transport §69 (0 %), anything else 21 %.
 */
export function defaultVatCode(tradeDirection: string, customer?: VatCustomer | null): VatCode {
  const country = vatCountry(customer?.country);
  if (country && country !== "CZ") {
    if (outsideEuVat(country)) return "OUT";
    if ((customer?.dic ?? "").trim()) return "RC";
  }
  return transportDirection(tradeDirection) ? "Z69" : "S21";
}

/**
 * Whether a job is an export or an import, by its Trade Direction: the word in the text, however it is
 * written ("Export (re)"), for the VAT code and the DUZP alike. null for neither (domestic, or blank).
 */
export function transportDirection(tradeDirection: string | null | undefined): "import" | "export" | null {
  const d = (tradeDirection ?? "").toLowerCase();
  if (d.includes("export")) return "export";
  return d.includes("import") ? "import" : null;
}

/**
 * The VAT code a line is invoiced with: an issuer who is not a VAT payer never charges
 * VAT; otherwise the code chosen on the line, or the default for the customer and the job.
 */
export function effectiveVatCode(
  chosen: string | null | undefined,
  tradeDirection: string,
  vatPayer: boolean,
  customer?: VatCustomer | null,
): VatCode {
  if (!vatPayer) return "NP";
  if (isVatCode(chosen) && chosen !== "NP") return chosen;
  return defaultVatCode(tradeDirection, customer);
}

// ── Exchange rates ────────────────────────────────────────────────────────────

/** CZK per 1 unit of the currency; CZK itself is 1. */
export type Rates = Record<string, number>;

function rateOf(currency: string, rates: Rates): number | null {
  if (!currency || currency === "CZK") return 1;
  const r = rates[currency];
  return typeof r === "number" && Number.isFinite(r) && r > 0 ? r : null;
}

// ── Dates ─────────────────────────────────────────────────────────────────────

/** Shipment dates come as ISO ("2026-10-02") or as the grid's MM/DD/YY(YY). "" if unknown. */
export function parseShipmentDate(raw: string | null | undefined): string {
  const txt = String(raw ?? "").trim();
  if (!txt) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(txt)) return txt.slice(0, 10);
  const m = txt.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (m) {
    const [, mm, dd, yy] = m;
    const year = yy!.length === 2 ? `20${yy}` : yy!;
    return `${year}-${mm!.padStart(2, "0")}-${dd!.padStart(2, "0")}`;
  }
  const parsed = new Date(txt);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString().slice(0, 10);
}

/** The department of the jobs Trucking runs (domestic road jobs). */
export { ROAD_DEPARTMENT, isDeliveryDated };

/**
 * DUZP default = the tax date (owner decision, 14 Oct 2026): ATA for imports, ATD for
 * exports; until that is known ETA / ETD; else today. Domestic and Road Department jobs: the
 * actual delivery date, else the planned one, else today.
 */
export function defaultDuzp(
  shipment: {
    tradeDirection: string;
    estimatedArrival: string | null;
    estimatedDeparture: string | null;
    actualArrival?: string | null;
    actualDeparture?: string | null;
    department?: string | null;
    actualDeliveryDate?: string | null;
    plannedDeliveryDate?: string | null;
  },
  today: string,
): string {
  if (isDeliveryDated(shipment)) {
    return parseShipmentDate(shipment.actualDeliveryDate) || parseShipmentDate(shipment.plannedDeliveryDate) || today;
  }
  const isExport = transportDirection(shipment.tradeDirection) === "export";
  const actual = parseShipmentDate(isExport ? shipment.actualDeparture : shipment.actualArrival);
  return actual || parseShipmentDate(isExport ? shipment.estimatedDeparture : shipment.estimatedArrival) || today;
}

/** The longest payment terms read as days: more is a typing mistake, not a term. */
const MAX_TERM_DAYS = 365;

/**
 * The days of payment terms written as one number of days: "14 days", "net 30", "30". PREPAYMENT is 0 (due on
 * issue). null for anything else - a discount for early payment, "EOM", "1000 days" - which is never guessed from
 * the first figure in the text.
 */
export function termDays(paymentTerms: string | null | undefined): number | null {
  const t = String(paymentTerms ?? "").trim();
  if (isPrepaymentTerms(t)) return 0;
  const m = /^(?:net\s*)?(\d{1,4})\s*(?:-?\s*days?|d|dn[íiůu]|den|dny)?\s*(?:net)?\.?$/i.exec(t);
  const days = m ? Number(m[1]) : null;
  return days !== null && days <= MAX_TERM_DAYS ? days : null;
}

/** The days until an invoice is due: the customer's payment terms, else (none, or not readable) the default. */
export function dueDays(paymentTerms: string | null | undefined, defaultDays: number): number {
  return termDays(paymentTerms) ?? defaultDays;
}

export function addDays(dateIso: string, days: number): string {
  const d = new Date(`${dateIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isIsoDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

// ── The invoice ───────────────────────────────────────────────────────────────

export interface SellingRowInput {
  id: string;
  category: string;
  /** The line's own text, set in Issue invoice: what the customer reads; empty = the description */
  invoiceText?: string | null;
  /** The row's Description in Costs Breakdown: the line's name unless it has text of its own; empty = the category */
  description?: string | null;
  qty: string | null;
  amount: string | null;
  currency: string;
  invoice: boolean;
  vatCode: string | null;
}

export interface InvoiceLineCalc {
  sourceSellingCostId: string;
  description: string;
  qty: number;
  /** Unit price as entered, in its own currency */
  unitPrice: number;
  unitCurrency: string;
  /** Line total in the invoice currency (rounded) */
  net: number;
  vatCode: VatCode;
  vatRate: number;
  /** Invoice-currency units per 1 unit_currency (ČNB cross rate × ROE %); 1 for the same currency */
  fxRate: number;
}

export interface VatSummaryRow {
  vatCode: VatCode;
  vatRate: number;
  base: number;
  vat: number;
  baseCzk: number;
  vatCzk: number;
}

export interface InvoiceCalc {
  currency: string;
  /** CZK per 1 unit of the invoice currency (1 for CZK) */
  fxRate: number;
  lines: InvoiceLineCalc[];
  vatSummary: VatSummaryRow[];
  net: number;
  vat: number;
  gross: number;
  netCzk: number;
  vatCzk: number;
  grossCzk: number;
  /** Currencies without a rate; their rows are left out, so issuing must be blocked. */
  missingCurrencies: string[];
  /** Ticked rows with a value that comes to 0.00 in the invoice currency: left out of the invoice. */
  zeroRows: { id: string; description: string }[];
}

/** What a selling row prints as its text: its own, else its Description, else the charge code's label. */
const rowText = (r: SellingRowInput) => r.invoiceText?.trim() || r.description?.trim() || chargeLabel(r.category) || "Service";

/** Whether a selling row has a value to invoice: an empty one is on no invoice, whatever its currency. */
export const hasValue = (r: Pick<SellingRowInput, "qty" | "amount">): boolean => toNumber(r.amount) * qtyOrOne(r.qty) !== 0;

export function calculateInvoice(input: {
  rows: SellingRowInput[];
  currency: string;
  /** ČNB rates valid on the DUZP, CZK per 1 unit */
  rates: Rates;
  /** Company ROE % in force on the DUZP; 100 = pure ČNB */
  roePct?: number;
  tradeDirection: string;
  vatPayer: boolean;
  /** The invoiced customer: its country and VAT number decide the default VAT code. */
  customer?: VatCustomer | null;
}): InvoiceCalc {
  const { rows, currency, rates, tradeDirection, vatPayer, customer } = input;
  const roe = (input.roePct ?? 100) / 100;
  const missing = new Set<string>();
  const billingRate = rateOf(currency, rates);
  if (billingRate === null) missing.add(currency);

  const lines: InvoiceLineCalc[] = [];
  const zeroRows: InvoiceCalc["zeroRows"] = [];
  for (const r of rows) {
    // An empty row asks for no rate: it is never on the invoice.
    if (!r.invoice || !hasValue(r)) continue;
    const qty = qtyOrOne(r.qty);
    const unitPrice = toNumber(r.amount);
    const from = rateOf(r.currency, rates);
    if (from === null) {
      missing.add(r.currency);
      continue;
    }
    if (billingRate === null) continue;
    // A sell price turned into another currency carries the ROE buffer; the same currency never does.
    const lineFx = (r.currency || "CZK") === currency ? 1 : (from / billingRate) * roe;
    const net = round2(unitPrice * qty * lineFx);
    if (net === 0) {
      zeroRows.push({ id: r.id, description: rowText(r) });
      continue;
    }
    const vatCode = effectiveVatCode(r.vatCode, tradeDirection, vatPayer, customer);
    lines.push({
      sourceSellingCostId: r.id,
      // the category is a charge code: the customer reads its label ("road_freight" -> "Road freight")
      description: rowText(r),
      qty,
      unitPrice,
      unitCurrency: r.currency || "CZK",
      net,
      vatCode,
      vatRate: VAT_CODE_INFO[vatCode].rate,
      fxRate: Math.round(lineFx * 1e6) / 1e6,
    });
  }

  const fxRate = billingRate ?? 0;
  return { ...summarise(lines, fxRate), currency, fxRate, lines, missingCurrencies: [...missing].sort(), zeroRows };
}

/** VAT recap and totals of a set of lines (also used for credit notes). */
export function summarise(lines: InvoiceLineCalc[], fxRate: number) {
  const byCode = new Map<VatCode, number>();
  for (const l of lines) byCode.set(l.vatCode, round2((byCode.get(l.vatCode) ?? 0) + l.net));

  const vatSummary: VatSummaryRow[] = [...byCode.entries()]
    .sort(([a], [b]) => VAT_CODES.indexOf(a) - VAT_CODES.indexOf(b))
    .map(([vatCode, base]) => {
      const rate = VAT_CODE_INFO[vatCode].rate;
      const baseCzk = round2(base * fxRate);
      return {
        vatCode,
        vatRate: rate,
        base,
        vat: round2((base * rate) / 100),
        baseCzk,
        // VAT for the tax authority is computed from the CZK base (§37 / §4 ZDPH)
        vatCzk: round2((baseCzk * rate) / 100),
      };
    });

  const net = round2(vatSummary.reduce((s, v) => s + v.base, 0));
  const vat = round2(vatSummary.reduce((s, v) => s + v.vat, 0));
  const netCzk = round2(vatSummary.reduce((s, v) => s + v.baseCzk, 0));
  const vatCzk = round2(vatSummary.reduce((s, v) => s + v.vatCzk, 0));
  return { vatSummary, net, vat, gross: round2(net + vat), netCzk, vatCzk, grossCzk: round2(netCzk + vatCzk) };
}

/** Lines of a credit note: the original lines with negative amounts. */
export function creditLines(lines: InvoiceLineCalc[]): InvoiceLineCalc[] {
  return lines.map((l) => ({ ...l, qty: -l.qty, net: round2(-l.net) }));
}

/** Totals of an issued document, as stored (numeric columns arrive as strings). */
export interface StoredTotals {
  net: string | number;
  vat: string | number;
  gross: string | number;
  netCzk: string | number;
  vatCzk: string | number;
  grossCzk: string | number;
  vatSummary: VatSummaryRow[];
}

/**
 * Totals of a credit note that reverses the whole invoice: the invoice's own stored totals
 * and VAT recap with the sign flipped. Recomputing them from the stored per-line rates could
 * differ by a few haléře from what the invoice said, so the credit note would not cancel it.
 */
export function creditTotals(original: StoredTotals) {
  const neg = (v: string | number) => round2(-toNumber(v));
  return {
    vatSummary: original.vatSummary.map((r) => ({
      vatCode: r.vatCode,
      vatRate: r.vatRate,
      base: neg(r.base),
      vat: neg(r.vat),
      baseCzk: neg(r.baseCzk),
      vatCzk: neg(r.vatCzk),
    })),
    net: neg(original.net),
    vat: neg(original.vat),
    gross: neg(original.gross),
    netCzk: neg(original.netCzk),
    vatCzk: neg(original.vatCzk),
    grossCzk: neg(original.grossCzk),
  };
}
