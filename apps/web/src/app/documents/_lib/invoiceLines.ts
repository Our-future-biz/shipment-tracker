import { ambiguousDay } from "./extraction";
import type { MasterInvoiceRow, SplitMethod } from "./masterInvoice";
import { splitLines } from "./masterInvoice";

// An invoice read line by line. A line whose B/L is a shipment's House B/L goes to that shipment.
// Any other is shared out over the ticked shipments by W/M or per shipment, unless a person chooses
// a shipment for it: the split is only for what can't be identified. Pure, so the sorting has its test.

/** A line that goes to the split instead of to one shipment. */
export const SPLIT_TARGET = "split";

export interface InvoiceLineDraft {
  bl: string;
  item: string;
  amount: string;
  currency: string;
  /** the charge code it is posted under; empty until one is chosen */
  category: string;
  /** chosen by a person: a shipment, or SPLIT_TARGET; absent = as its B/L says */
  target?: string;
}

export interface BlShipment {
  shipmentId: string;
  jobNumber: string;
  houseBol: string;
  /** Cancelled Shipment: it still takes its costs, said to the user; a live shipment with the same B/L goes first */
  cancelled?: boolean;
}

export type LineMatch =
  /** its B/L is this shipment's House B/L */
  | { kind: "bl"; shipmentId: string }
  /** its B/L is the master job's: it belongs to all of them */
  | { kind: "master" }
  /** it names no B/L */
  | { kind: "no-bl" }
  /** no shipment of the master job has its B/L */
  | { kind: "not-found" }
  /** more than one shipment has its B/L */
  | { kind: "ambiguous"; jobNumbers: string[] };

/** A B/L as compared: capitals, without spaces or punctuation. */
export const blKey = (bl: string | null | undefined): string => (bl ?? "").toUpperCase().replace(/[^A-Z0-9À-ÖØ-öø-ɏ]/g, "");

// A shipment's field may hold more than one number ("A1, B2"); a space may sit inside one ("GLSL 2606").
const blKeysOf = (field: string): string[] => field.split(/[,;]+/).map(blKey).filter(Boolean);

/** Whether the invoice names a B/L on any line: only then is it sorted by them. */
export const namesBls = (lines: readonly InvoiceLineDraft[]): boolean => lines.some((l) => blKey(l.bl));

/**
 * What a line's B/L says about where it belongs, among the shipments of the chosen master job. A
 * cancelled shipment takes a line only when no live one has the B/L (owner's answer 23 Dec: warned, not refused).
 */
export function matchLine(line: Pick<InvoiceLineDraft, "bl">, shipments: readonly BlShipment[], masterBols: readonly string[] = []): LineMatch {
  const key = blKey(line.bl);
  if (!key) return { kind: "no-bl" };
  const found = shipments.filter((s) => blKeysOf(s.houseBol).includes(key));
  const live = found.filter((s) => !s.cancelled);
  const own = live.length > 0 ? live : found;
  if (own.length === 1) return { kind: "bl", shipmentId: own[0]!.shipmentId };
  if (own.length > 1) return { kind: "ambiguous", jobNumbers: own.map((s) => s.jobNumber) };
  return masterBols.flatMap(blKeysOf).includes(key) ? { kind: "master" } : { kind: "not-found" };
}

/** Where a line goes: where a person sent it, else the shipment its B/L names, else the split. */
export const lineTarget = (line: InvoiceLineDraft, match: LineMatch): string => line.target ?? (match.kind === "bl" ? match.shipmentId : SPLIT_TARGET);

/** Whether a line asks to be looked at: its shipment couldn't be identified and nobody chose one. */
export const lineFlagged = (line: InvoiceLineDraft, match: LineMatch): boolean => !line.target && match.kind !== "bl" && match.kind !== "master";

/** What the screen says about a line that goes to the split by itself. */
export function matchNote(match: LineMatch): string | null {
  if (match.kind === "master") return "Master B/L: shared by all its shipments";
  if (match.kind === "no-bl") return "No B/L on this line: goes to the split unless you choose";
  if (match.kind === "not-found") return "This B/L is on no shipment of the master job: goes to the split unless you choose";
  if (match.kind === "ambiguous") return `${match.jobNumbers.join(", ")} have this B/L: goes to the split unless you choose`;
  return null;
}

/**
 * A line's amount as typed or read ("1,177.20", "1 177,20", "1,250", "-45"), to the cent, or null when it is
 * no amount: anything but digits, separators and a minus in front, or 0. Read as the server reads an
 * invoice's amounts (extraction/lib/invoiceLines.ts plainAmount) and as the money fields read them
 * (money.ts parseMoney): a lone "," before three digits separates thousands ("1,250" is 1250, not 1.25).
 * A "." or "," separates thousands when exactly three digits follow it and the other separator is in
 * the number too, or it comes more than once, or it is a lone ","; any other is the decimal point, and
 * with both the last one always is.
 */
export function lineAmount(text: string | undefined): number | null {
  const match = /^(-?)([\d.,]+)$/.exec((text ?? "").replace(/[\s\u00a0\u202f]/g, ""));
  if (!match) return null;
  const sign = match[1] ? -1 : 1;
  const body = match[2]!;
  const both = body.includes(".") && body.includes(",");
  const separators = [...body].flatMap((ch, i) => (ch === "." || ch === "," ? [i] : []));
  const last = separators[separators.length - 1];
  let decimalAt = -1;
  for (const i of separators) {
    const ch = body[i]!;
    const repeats = body.indexOf(ch) !== body.lastIndexOf(ch);
    const thousands = !(both && i === last) && /^\d{3}(?!\d)/.test(body.slice(i + 1)) && (both || repeats || ch === ",");
    // A second decimal point, or thousands after the decimals, is no number.
    if (decimalAt >= 0) return null;
    if (!thousands) decimalAt = i;
  }
  const digits = (from: number, to?: number) => body.slice(from, to).replace(/[.,]/g, "");
  const whole = decimalAt < 0 ? digits(0) : digits(0, decimalAt);
  const fraction = decimalAt < 0 ? "" : body.slice(decimalAt + 1);
  if (!/^\d*$/.test(fraction) || !(whole + fraction) || whole.length > 12) return null;
  // Rounded half up on the digits themselves, so 0.005 is 0.01 whatever binary makes of it.
  const cents = Number(`${whole || "0"}${fraction.padEnd(2, "0").slice(0, 2)}`) + (Number(fraction[2] ?? "0") >= 5 ? 1 : 0);
  return cents === 0 ? null : (sign * cents) / 100;
}

const centsOf = (l: InvoiceLineDraft) => Math.round((lineAmount(l.amount) ?? 0) * 100);

/** The sum of the lines in cents, per currency. */
export function linesTotals(lines: readonly InvoiceLineDraft[], fallbackCurrency: string): Map<string, number> {
  const totals = new Map<string, number>();
  for (const l of lines) {
    const currency = l.currency || fallbackCurrency;
    totals.set(currency, (totals.get(currency) ?? 0) + centsOf(l));
  }
  return totals;
}

/**
 * Whether lines of an invoice with VAT come to more than its total without VAT: some still have the VAT in them, and
 * posted as they are the jobs would bear it. A cent a line is let go for rounding; a total only rounded to the whole
 * crown is no VAT (netProblem).
 */
export function linesIncludeVat(lines: readonly InvoiceLineDraft[], currency: string, net: number, gross: number): boolean {
  const cents = linesTotals(lines, currency);
  if (cents.size !== 1 || !cents.has(currency)) return false;
  return Math.abs(gross) - Math.abs(net) > 1 && Math.abs(cents.get(currency)!) - Math.round(Math.abs(net) * 100) > lines.length;
}

/**
 * On a credit note, the lines that would add buying: the server refuses any row above 0. A line printed
 * plus is fine while the lines going the same way under its charge and currency come to a deduction
 * (a charge among the credits); otherwise it is marked, and nothing is posted until it is corrected.
 */
export function creditLinesAbove0(lines: readonly InvoiceLineDraft[], matches: readonly LineMatch[], fallbackCurrency: string): Set<number> {
  const keyOf = (l: InvoiceLineDraft, i: number) => `${lineTarget(l, matches[i]!)} ${l.category} ${l.currency || fallbackCurrency}`;
  const sums = new Map<string, number>();
  lines.forEach((l, i) => sums.set(keyOf(l, i), (sums.get(keyOf(l, i)) ?? 0) + centsOf(l)));
  return new Set(lines.flatMap((l, i) => (centsOf(l) > 0 && sums.get(keyOf(l, i))! > 0 ? [i] : [])));
}

/** Whether a line stops the invoice from being posted: an amount that is none, or a credit note's line adding buying. */
export function invoiceLinesInvalid(lines: readonly InvoiceLineDraft[], matches: readonly LineMatch[], currency: string, creditNote: boolean): boolean {
  return lines.some((l) => lineAmount(l.amount) === null) || (creditNote && creditLinesAbove0(lines, matches, currency).size > 0);
}

/**
 * The lines as the server posts them, or null while something is missing: a charge, an amount or a
 * currency (its own, else the invoice's) on any line, or, when a line goes to the split, how to split
 * and somebody to split it over.
 */
export function invoicePostLines(
  lines: readonly InvoiceLineDraft[],
  matches: readonly LineMatch[],
  rows: readonly MasterInvoiceRow[],
  ticked: ReadonlySet<string>,
  method: SplitMethod | null,
  fallbackCurrency: string,
) {
  if (!lines.length || lines.some((l) => !l.category || lineAmount(l.amount) === null || !(l.currency || fallbackCurrency))) return null;
  const toSplit = lines.some((l, i) => lineTarget(l, matches[i]!) === SPLIT_TARGET);
  if (toSplit && !method) return null;
  const split = toSplit ? splitLines([...rows], ticked, method!) : [];
  if (toSplit && !split.some((s) => s.weight > 0)) return null;
  return lines.map((l, i) => {
    const target = lineTarget(l, matches[i]!);
    // The B/L goes along: the server checks a line placed by it against its shipment's House B/L, and
    // one a person sent elsewhere only against the master job.
    const base = { category: l.category, amount: lineAmount(l.amount)!.toFixed(2), currency: l.currency || fallbackCurrency, item: l.item.slice(0, 300), bl: l.bl || undefined };
    return target === SPLIT_TARGET ? { ...base, split } : { ...base, shipmentId: target, chosen: l.target !== undefined };
  });
}

/** Whether anything goes to the split, so how to split must be asked. */
export const anyToSplit = (lines: readonly InvoiceLineDraft[], matches: readonly LineMatch[]): boolean =>
  lines.some((l, i) => lineTarget(l, matches[i]!) === SPLIT_TARGET);

/** A credit note's total as it is posted: minus, however it is printed; left as it is when it is no number. */
export function creditAmount(amount: string | undefined): string {
  if (!amount?.trim()) return "";
  const n = lineAmount(amount);
  return n === null ? amount : (-Math.abs(n)).toFixed(2);
}

/**
 * A credit note's lines as they are posted, adding up to a deduction. Documents print them plus or
 * minus: lines that come to more than 0 are turned round, and a charge among credits stays one.
 */
export function creditLines(lines: readonly InvoiceLineDraft[]): InvoiceLineDraft[] {
  const cents = lines.reduce((sum, l) => sum + centsOf(l), 0);
  if (cents <= 0) return [...lines];
  return lines.map((l) => {
    const amount = lineAmount(l.amount);
    return amount === null ? l : { ...l, amount: (-amount).toFixed(2) };
  });
}

/**
 * A day as the reader gives it (DD/MM/YYYY, or printed 17.11.2026, or already 2026-11-17) in the API's
 * yyyy-mm-dd; "" when it is no real day (31/02/2026) or day and
 * month could be swapped (05/04/2027), so it is left out rather than sent wrong.
 */
export function readDay(text: string | undefined): string {
  const s = (text ?? "").trim();
  if (ambiguousDay(s)) return "";
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  const dmy = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(s);
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : dmy ? [dmy[3], dmy[2], dmy[1]] : [];
  if (!y || !m || !d) return "";
  const day = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (day.getUTCFullYear() !== Number(y) || day.getUTCMonth() !== Number(m) - 1 || day.getUTCDate() !== Number(d)) return "";
  return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

/** What was read of an invoice as a whole, as InvoiceExtracted holds it. */
export interface InvoiceDocumentRead {
  invoice_date?: string;
  due_date?: string;
  total_amount?: string;
  total_net?: string;
  currency?: string;
}

/**
 * What was read of the document as a whole, kept on its Accounts Payable record (Council Outlay 9, D6): its
 * days, its totals with VAT (owed to the supplier) and without it (borne by the jobs) and its currency - only
 * what was read and makes sense. A credit note's totals go minus, as its rows are posted.
 */
export function invoiceDocumentDetails(
  read: InvoiceDocumentRead,
  creditNote: boolean,
): { issueDate?: string; dueDate?: string; totalGross?: string; totalNet?: string; vatAmount?: string; currency?: string } {
  const issueDate = readDay(read.invoice_date);
  const dueDate = readDay(read.due_date);
  const signed = (text: string | undefined) => {
    const total = lineAmount(text);
    return total === null || total === 0 ? "" : creditNote ? (-Math.abs(total)).toFixed(2) : total > 0 ? total.toFixed(2) : "";
  };
  const totalGross = signed(read.total_amount);
  const totalNet = signed(read.total_net);
  // What is between the two, so the record always adds up, also after one was corrected by hand.
  const vatAmount = totalGross && totalNet ? (Number(totalGross) - Number(totalNet)).toFixed(2) : "";
  const currency = (read.currency ?? "").trim().toUpperCase();
  return {
    ...(issueDate ? { issueDate } : {}),
    ...(dueDate ? { dueDate } : {}),
    ...(totalGross ? { totalGross } : {}),
    ...(totalNet ? { totalNet } : {}),
    ...(vatAmount ? { vatAmount } : {}),
    ...(/^[A-Z]{3}$/.test(currency) ? { currency } : {}),
  };
}

/** Whether a document read as an invoice deducts: its total is a minus, or its lines come to one. */
export function looksLikeCreditNote(total: string | undefined, lines: readonly InvoiceLineDraft[]): boolean {
  return (lineAmount(total) ?? 0) < 0 || lines.reduce((sum, l) => sum + centsOf(l), 0) < 0;
}

/** The B/Ls the lines name that are neither the shipment's House B/L nor its Master B/L, each once, as printed. */
export function blsOfOthers(lines: readonly Pick<InvoiceLineDraft, "bl">[], shipment: { houseBolNumber?: string | null; masterBolNumber?: string | null }): string[] {
  const own = new Set([...blKeysOf(shipment.houseBolNumber ?? ""), ...blKeysOf(shipment.masterBolNumber ?? "")]);
  const others = new Map<string, string>();
  for (const { bl } of lines) if (blKey(bl) && !own.has(blKey(bl)) && !others.has(blKey(bl))) others.set(blKey(bl), bl.trim());
  return [...others.values()];
}

/**
 * Why an invoice's total without VAT can't be posted; "" when it can. The jobs bear the amount without VAT
 * (owner's answer 23 Dec), so one the document did not state is asked for, never taken from the total.
 */
export function netProblem(net: string | undefined, gross: string | undefined, creditNote: boolean): string {
  if (!net?.trim()) return "Not read: write the total without VAT.";
  const n = lineAmount(net);
  const g = lineAmount(gross);
  if (n === null || n === 0 || (!creditNote && n < 0)) return "Write the total without VAT as an amount.";
  // An invoice's total may be rounded to the whole crown.
  return g !== null && Math.abs(n) > Math.abs(g) + 1 ? "It is more than the total with VAT." : "";
}
