import type { CockpitTile } from "@/components/cockpit/CockpitTiles";
import type { CockpitSignalFamily } from "@/components/cockpit/signals";
import type { TruckingManagersMoney, TruckingMoneyFigure, TruckingMoneySignal } from "@/hooks/useTruckingManagersMoney";
import { amountsText } from "@/lib/amounts";
import { formatDate } from "@/lib/date";
import { managersHref } from "./cockpit";
import { limitText, nth, workingDays, type Limits, type LimitText } from "./limits";

// What Trucking → Managers → Money says and where it leads (Council Outlay 16, step 5). Which money needs someone, and
// how urgently, is the server's to say (apps/api trucking/lib/managersMoney); this names it. An amount is never added
// to one of another currency, and what could not be read is "–", never 0.

export type MoneyFamily = CockpitSignalFamily & { key: TruckingMoneySignal };

interface Family {
  key: TruckingMoneySignal;
  label: LimitText;
  hint: LimitText;
}
const family = (key: TruckingMoneySignal, label: LimitText, hint: LimitText): Family => ({ key, label, hint });

/** The signal tiles: what we pay the hauliers, what is owed back, what we charge on, then the books. */
const FAMILIES: readonly Family[] = [
  family("overdue", "Haulier invoices overdue", "Approved, not paid, and past our due date. With VAT"),
  family("dueSoon", { soon: "Due soon", text: (l) => `Due within ${l.dueSoonDays} days` }, { soon: "Approved, not paid, and due soon. With VAT", text: (l) => `Approved, not paid, and due today or in the next ${l.dueSoonDays} days. With VAT` }),
  family("blocked", "Blocked", "The haulier is an unreliable VAT payer, or the account is not one published in the VAT register: nobody can approve the invoice until that is put right. With VAT"),
  family("toApprove", "Invoices to approve", {
    soon: "Haulier invoices and credit notes a manager has not decided. With VAT; a credit note takes off",
    text: (l) => `Haulier invoices and credit notes a manager has not decided for ${workingDays(l.invoiceWaitsDays)}, or due within ${l.invoiceDueDays}. They are decided on the invoice. With VAT; a credit note takes off`,
  }),
  family("creditOwed", "Credit owed back", {
    soon: "A haulier owes us a credit note on an approved invoice. Without VAT",
    text: (l) => `A haulier owes us a credit note on an invoice approved more than ${l.creditOwedDays} days ago; urgent at once when the invoice is already paid. Without VAT`,
  }),
  family("exceptionCharged", "Charged, exception still open", {
    soon: "An exception charged to the customer and not closed. Without VAT",
    text: (l) => `An exception charged to the customer ${workingDays(l.exceptionChargedDays)} ago or more and not closed: it keeps the consignment from Ready to bill. Without VAT`,
  }),
  family("repriced", "Price changed after the order", { soon: "A manager changed a haulier's price after the transport order went out", text: (l) => `A manager changed a haulier's price in the last ${l.repricedDays} days, after the transport order went out` }),
  family("internalMonth", "Internal months", {
    soon: "An internal billing month over and not closed, or with charges no Internal tariff priced. Without VAT",
    text: (l) => `An internal billing month over and not closed by the ${nth(l.monthCloseDay)} working day of the next one, or a month with charges no Internal tariff priced. Without VAT`,
  }),
  family("monthEnd", "Month-end to accrue", {
    soon: "Around the end of a month: what the hauliers will still invoice for it. Without VAT",
    text: (l) => `In the last ${l.monthEndDays} and the first ${l.monthEndDays} working days of a month: what the hauliers will still invoice for it, until the month is closed. Without VAT`,
  }),
  family("notInPohoda", "Not in Pohoda", {
    soon: "Approved haulier invoices and credit notes that went to Pohoda neither in an export nor by hand. With VAT",
    text: (l) => `Haulier invoices and credit notes approved ${workingDays(l.pohodaDays)} ago or more that went to Pohoda neither in an export nor by hand. With VAT`,
  }),
];

export const moneySignals = (limits?: Limits | null): MoneyFamily[] => FAMILIES.map(({ key, label, hint }) => ({ key, kinds: [key], label: limitText(label, limits), hint: limitText(hint, limits) }));

/** The tile ?signal= names; null for none, or an unknown one. */
export const moneySignalOf = (param: string | null, limits?: Limits | null): MoneyFamily | null => moneySignals(limits).find((f) => f.key === param) ?? null;

/** What we pay a haulier is with VAT; what something costs, is owed back or is charged for, without (Owl Council 4, F9). */
export type Vat = "with VAT" | "without VAT";
const PAID: readonly TruckingMoneySignal[] = ["overdue", "dueSoon", "blocked", "toApprove", "notInPohoda"];
export const vatOf = (signal: TruckingMoneySignal): Vat => (PAID.includes(signal) ? "with VAT" : "without VAT");
export const vatText = (withVat: boolean): Vat => (withVat ? "with VAT" : "without VAT");

/** "2 · 14,520.00 CZK with VAT"; "0" for none, "–" for what was not read. */
export function figureText(figure: TruckingMoneyFigure | null, vat?: Vat): string {
  if (!figure) return "–";
  return figure.count && figure.sums.length ? `${figure.count} · ${amountsText(figure.sums)}${vat ? ` ${vat}` : ""}` : String(figure.count);
}

const INVOICES = "/trucking?tab=haulierInvoices";
export const MONTH_END_HREF = (month: string) => `/trucking?tab=reports&month=${month}`;
/** Work not yet invoiced to customers is judged there for every job; its Road filter is Trucking's. */
export const BILLING_HREF = "/shipments/managers?tab=money&mode=road";

/** "December 2026" */
export const monthLabel = (month: string): string => new Date(`${month}-01T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** The whole sums behind the signals, each leading to the list it adds up. */
export function moneyFigures({ figures: f }: Pick<TruckingManagersMoney, "figures">): CockpitTile[] {
  const monthEnd = f.monthEnd;
  return [
    { key: "toApprove", label: "Invoices to approve", value: figureText(f.toApprove, "with VAT"), href: managersHref({ tab: "approvals", scope: null, signal: null }), hint: "Every haulier invoice and credit note waiting for a manager. With VAT; a credit note takes off" },
    {
      key: "toPay",
      label: "Approved, to pay",
      value: figureText(f.toPay, "with VAT"),
      href: `${INVOICES}&view=toPay`,
      hint: `Approved haulier invoices not paid yet. With VAT${f.paymentNotTracked ? `. Not in it: ${f.paymentNotTracked} approved before payments were noted here, which may have been paid` : ""}`,
    },
    { key: "creditOwed", label: "Credit owed back", value: figureText(f.creditOwed, "without VAT"), href: `${INVOICES}&view=creditOwed`, hint: "What hauliers still owe back on approved invoices. Opens those invoices" },
    { key: "exceptionCharged", label: "Charged, exception open", value: figureText(f.exceptionCharged, "without VAT"), href: "/trucking?view=openExceptions", hint: "Every exception charged to the customer and not closed yet. Opens the consignments with an open exception, the undecided ones too" },
    { key: "notInPohoda", label: "Not in Pohoda", value: f.notInPohoda === null ? "–" : String(f.notInPohoda), href: `${INVOICES}&view=notInPohoda`, hint: "Every approved haulier invoice and credit note that has not gone to Pohoda" },
    {
      key: "monthEnd",
      label: monthEnd ? `To accrue, ${monthLabel(monthEnd.month)}` : "To accrue",
      value: monthEnd ? figureText(monthEndTotal(monthEnd), "without VAT") : "–",
      href: monthEnd ? MONTH_END_HREF(monthEnd.month) : undefined,
      hint: monthEnd
        ? `What the hauliers will still invoice, without VAT. No invoice in: ${figureText(monthEnd.noInvoice)}. Invoice waiting for approval: ${figureText(monthEnd.waiting)}. Approved, not in Pohoda: ${figureText(monthEnd.approved)}${monthEnd.unpriced ? `. Not in it: ${monthEnd.unpriced} done without a price` : ""}${monthEnd.closed ? ". The month is closed: as stored then" : monthEnd.closesOn ? `. Not closed yet: the app closes it on ${formatDate(monthEnd.closesOn)}` : ""}`
        : undefined,
    },
  ];
}

function monthEndTotal(m: NonNullable<TruckingManagersMoney["figures"]["monthEnd"]>): TruckingMoneyFigure {
  const parts = [m.noInvoice, m.waiting, m.approved];
  const sum = (currency: "CZK" | "EUR") => Math.round(parts.flatMap((p) => p.sums).reduce((n, s) => n + (s.currency === currency ? s.amount : 0), 0) * 100) / 100;
  return {
    count: parts.reduce((n, p) => n + p.count, 0),
    sums: (["CZK", "EUR"] as const).map((currency) => ({ currency, amount: sum(currency) })).filter((s) => s.amount !== 0),
  };
}

/** The "this month" line: what was given away, passed on and changed. */
export const monthFigures = ({ thisMonth: m }: Pick<TruckingManagersMoney, "thisMonth">): { label: string; value: string }[] => [
  { label: "Extras to hauliers absorbed", value: figureText(m.extrasAbsorbed) },
  { label: "Invoice differences absorbed", value: figureText(m.absorbed) },
  { label: "charged on", value: figureText(m.recharged) },
  { label: "claimed back", value: figureText(m.claimed) },
  { label: "Prices changed after the order", value: m.repriced === null ? "–" : String(m.repriced) },
];
