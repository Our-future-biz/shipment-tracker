import { amountEdited, amountInBox, formatAmount, normaliseAmount, parseMoney, round2 } from "@/lib/money";
import { formatDate } from "@/lib/date";
import type { PayableInvoice } from "./payables";

// "Edit details…" of a supplier invoice: what its boxes start with, what is sent, and what happens when the invoice is
// changed by someone else while the form is open. The form keeps the invoice it was opened on (`base`): a field nobody
// touched here is never sent, so it can't write an old figure over a new one. Pure, so it is unit-tested.

type DetailsInvoice = Pick<PayableInvoice, "issueDate" | "due" | "dueSource" | "totalNet" | "vatAmount" | "totalGross" | "currency" | "kind">;

/** The form's boxes, as text. */
export interface DetailsValues {
  issueDate: string;
  dueDate: string;
  totalNet: string;
  vatAmount: string;
  totalGross: string;
  currency: string;
  kind: PayableInvoice["kind"];
}

type Field = keyof DetailsValues;
const FIELDS: Field[] = ["issueDate", "dueDate", "kind", "totalNet", "vatAmount", "totalGross", "currency"];
const AMOUNTS = ["totalNet", "vatAmount", "totalGross"] as const;

export const DETAIL_LABELS: Record<Field, string> = {
  issueDate: "issue date",
  dueDate: "due date",
  kind: "kind",
  totalNet: "total without VAT",
  vatAmount: "VAT",
  totalGross: "total with VAT",
  currency: "currency",
};

const isAmount = (f: Field): f is (typeof AMOUNTS)[number] => (AMOUNTS as readonly Field[]).includes(f);

/** What the boxes show of an invoice. A due day worked out from the supplier's terms is not the invoice's own: empty then. */
export function detailsOf(i: DetailsInvoice): DetailsValues {
  return {
    issueDate: i.issueDate ?? "",
    dueDate: i.dueSource === "invoice" ? (i.due ?? "") : "",
    totalNet: amountInBox(i.totalNet),
    vatAmount: amountInBox(i.vatAmount),
    totalGross: amountInBox(i.totalGross),
    currency: i.currency,
    kind: i.kind,
  };
}

/** A typed amount with the minus the app itself prints ("−100", copied from a page) as the one on the keyboard. */
const typed = (text: string) => text.replace(/\u2212/g, "-");

/** Whether a field says something else: an amount by its figure ("12100" is "12,100.00"), the rest by the text. */
const differs = (f: Field, a: DetailsValues, b: DetailsValues) => (isAmount(f) ? amountEdited(typed(a[f]), typed(b[f])) : a[f] !== b[f]);

/** The fields whose text is no amount ("abc", "2 x 6050", "1e5"): said at the field, never read as another figure. */
export const badAmounts = (v: DetailsValues): (typeof AMOUNTS)[number][] => AMOUNTS.filter((f) => parseMoney(typed(v[f])) === null);

/** Only what was changed here, as the server takes it; an emptied field clears it. */
export function detailsChanges(v: DetailsValues, base: DetailsValues): Partial<DetailsValues> {
  const out: Partial<DetailsValues> = {};
  for (const f of FIELDS) {
    if (!differs(f, v, base)) continue;
    if (isAmount(f)) out[f] = normaliseAmount(typed(v[f])) ?? "";
    else if (f === "kind") out.kind = v.kind;
    else out[f] = v[f];
  }
  return out;
}

/** The details someone else changed since the form was opened, by name; none when only other things of the invoice moved. */
export const changedSince = (base: DetailsValues, now: DetailsValues): string[] => FIELDS.filter((f) => differs(f, now, base)).map((f) => DETAIL_LABELS[f]);

/** The form taken over to the invoice as it is now: what was typed here stays, every other field shows the new value. */
export function rebased(v: DetailsValues, base: DetailsValues, now: DetailsValues): DetailsValues {
  const out = { ...now };
  for (const f of FIELDS) if (differs(f, v, base)) Object.assign(out, { [f]: v[f] });
  return out;
}

/** How far the total with VAT may be from its parts by rounding alone (a total in whole crowns). */
const TOTAL_ROUNDING = 1;

/** What looks like a slip in the details, in plain words (the server marks the same: lib/supplierInvoices detailMarksOf). Said, not refused: a document can carry such figures. */
export function detailWarnings(v: DetailsValues, today: string): string[] {
  const out: string[] = [];
  if (v.issueDate && v.issueDate > today) out.push(`The issue date ${formatDate(v.issueDate)} is after today: check the year`);
  if (v.issueDate && v.dueDate && v.dueDate < v.issueDate) out.push(`The due date ${formatDate(v.dueDate)} is before the issue date ${formatDate(v.issueDate)}`);
  const [net, vat, gross] = AMOUNTS.map((f) => (v[f].trim() ? parseMoney(typed(v[f])) : null));
  // A credit note's totals may be written with their minus or without.
  if (net != null && vat != null && gross != null && Math.abs(round2(net + vat - gross)) > TOTAL_ROUNDING && Math.abs(Math.abs(net + vat) - Math.abs(gross)) > TOTAL_ROUNDING) {
    out.push(`The total without VAT and the VAT come to ${formatAmount(round2(net + vat), v.currency)}, not to the total with VAT ${formatAmount(gross, v.currency)}`);
  }
  return out;
}
