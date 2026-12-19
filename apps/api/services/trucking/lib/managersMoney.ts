import { addDays, businessDay } from "../../../lib/businessDate";
import { attentionSignal, cockpitCard, rankRow, urgentSignal, type CockpitSignal, type RankedRow } from "../../../lib/cockpit";
import { addWorkingDays, previousWorkingDay } from "../../../lib/workingDays";
import type { HaulierInvoice, JobHaulierInvoices } from "../interfaces/haulierInvoice.interfaces";
import type { TruckingMoneyAmount, TruckingMoneyFigure, TruckingMoneyList, TruckingMoneyMonthEnd, TruckingMoneyRow, TruckingMoneySignal } from "../interfaces/managers.interfaces";
import { EXCEPTION_ATTENTION_WORKING_DAYS } from "./consignmentSignals";
import { formatDay } from "./format";
import { invoiceApprovalLevel, invoiceAsks, waitedWorkingDays } from "./managersApprovals";
import { accrualState, type AccrualRow, type AccrualState } from "./monthEnd";

// Trucking → Managers, the Money tab (Council Outlay 16, step 5): which money needs a manager, and how urgently.
// Pure; every limit of the tab is here. An amount is never added to one of another currency. The work not yet
// invoiced to customers is not judged here: Shipments → Managers → Money does that for every job.

/** An approved invoice is asked about this many days before it is due; past its due date it is urgent. */
const DUE_SOON_DAYS = 7;
/** What a haulier owes back is asked about after this many days; at once, as urgent, when its invoice is paid already. */
const CREDIT_OWED_DAYS = 14;
/** A price changed after the order went out stays on the page for so many days. */
export const REPRICED_SHOWN_DAYS = 7;
/** Settled invoices approved longer ago than this are not looked at for a credit still owed. */
export const SETTLED_DAYS = 365;
/** An approved document should be in Pohoda within so many working days. */
const POHODA_WORKING_DAYS = 2;
/** An internal month is closed by this working day of the next one (D22). */
const MONTH_CLOSE_WORKING_DAY = 3;
/** The month end is the last and the first so many working days of a month. */
const MONTH_END_WORKING_DAYS = 3;

/** Lower comes first in its card. */
const RANK: Record<TruckingMoneySignal, number> = { overdue: 10, blocked: 11, toApprove: 12, internalMonth: 13, monthEnd: 14, creditOwed: 15, dueSoon: 16, exceptionCharged: 17, repriced: 18, notInPohoda: 19 };
export const MONEY_SIGNALS = Object.keys(RANK) as TruckingMoneySignal[];

export interface MoneyDays {
  today: string;
  holidays: readonly string[];
}

/** The amounts summed per currency, CZK before EUR. */
export function sumsOf(amounts: readonly TruckingMoneyAmount[]): TruckingMoneyAmount[] {
  const sums = new Map<"CZK" | "EUR", number>();
  for (const a of amounts) sums.set(a.currency, Math.round(((sums.get(a.currency) ?? 0) + a.amount) * 100) / 100);
  return [...sums].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => a.currency.localeCompare(b.currency));
}

export const figureOf = (amounts: readonly TruckingMoneyAmount[]): TruckingMoneyFigure => ({ count: amounts.length, sums: sumsOf(amounts) });

/** Something a manager may have to look at. Without a tag it stays off the cards. */
export interface MoneyItem {
  row: Omit<TruckingMoneyRow, "tags">;
  tags: (CockpitSignal & { kind: TruckingMoneySignal })[];
  /** What each of its signals stands for, when it is not the row's own amount: what its tile adds up */
  amounts?: Partial<Record<TruckingMoneySignal, TruckingMoneyAmount[]>>;
  /** How many things a signal stands for when one row speaks of several */
  count?: number;
  /** The smallest comes first among equals */
  order: string;
}

const tag = (urgent: boolean, kind: TruckingMoneySignal, text: string) => (urgent ? urgentSignal : attentionSignal)(RANK[kind], text, kind) as MoneyItem["tags"][number];
const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
const documents = (n: number) => `${n} document${n === 1 ? "" : "s"}`;

/** "December 2026" */
export const monthName = (month: string): string => {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y!, m! - 1, 1)));
};

/** With VAT; a credit note takes off. */
export const gross = (i: Pick<HaulierInvoice, "kind" | "totalGross" | "currency">): TruckingMoneyAmount => ({ currency: i.currency, amount: i.kind === "CREDIT_NOTE" ? -i.totalGross : i.totalGross });

/** An approved invoice we still owe, of those whose payment is noted here. */
export const isToPay = (i: HaulierInvoice): boolean => i.status === "APPROVED" && i.kind === "INVOICE" && !i.payment && i.paymentTracked;

/** Whether nothing has put it in the books yet. */
export const notInPohoda = (i: HaulierInvoice): boolean => i.status === "APPROVED" && !i.pohodaExportedAt;

/** An invoice or credit note: overdue or due soon, blocked, waiting for approval, owed a credit on. */
export function invoiceItem(i: HaulierInvoice, { today, holidays }: MoneyDays): MoneyItem {
  const tags: MoneyItem["tags"] = [];
  const notes: string[] = [];
  if (i.daysOverdue > 0) tags.push(tag(true, "overdue", `${days(i.daysOverdue)} overdue`));
  else if (isToPay(i) && i.dueDate && i.dueDate <= addDays(today, DUE_SOON_DAYS)) tags.push(tag(false, "dueSoon", i.dueDate === today ? "Due today" : `Due ${formatDay(i.dueDate)}`));
  if (tags.length && i.payReasons.length) notes.push(`May not be paid yet: ${i.payReasons.join("; ")}`);
  if (i.status === "BLOCKED") {
    tags.push(tag(true, "blocked", "Blocked by the VAT register check"));
    notes.push(i.blockReasons.join("; "));
  }
  const level = i.status === "NEEDS_APPROVAL" ? invoiceApprovalLevel(i, today, holidays) : null;
  if (level) {
    const due = i.kind === "INVOICE" && i.dueDate ? `, due ${formatDay(i.dueDate)}` : "";
    tags.push(tag(level === "urgent", "toApprove", `${i.kind === "CREDIT_NOTE" ? "Credit note" : "Invoice"} to approve since ${formatDay(businessDay(new Date(i.createdAt)))}${due}`));
    notes.push(invoiceAsks(i));
  }
  const owed = sumsOf(i.creditOwed);
  if (owed.length) {
    const since = businessDay(new Date(i.differenceDecision?.at ?? i.approval?.at ?? i.createdAt));
    const text = `${owed.map((o) => `${o.amount.toLocaleString("en-GB")} ${o.currency}`).join(", ")} without VAT owed back${i.payment ? ", the invoice is paid" : ""}`;
    if (i.payment || addDays(since, CREDIT_OWED_DAYS) < today) tags.push(tag(!!i.payment, "creditOwed", text));
  }
  return {
    row: { id: `invoice:${i.id}`, ref: i.invoiceNumber, who: i.haulierName, note: notes.filter(Boolean).join(" · "), amount: gross(i), withVat: true, href: `/trucking/haulier-invoices/${i.id}` },
    tags,
    amounts: { creditOwed: owed },
    order: i.dueDate ?? i.createdAt,
  };
}

/** One row for every approved document that should be in Pohoda by now: the list they open is worked through at once. */
export function pohodaItem(invoices: readonly HaulierInvoice[], { today, holidays }: MoneyDays): MoneyItem | null {
  const late = invoices.filter((i) => notInPohoda(i) && i.approval && waitedWorkingDays(businessDay(new Date(i.approval.at)), POHODA_WORKING_DAYS, today, holidays));
  if (!late.length) return null;
  return {
    row: { id: "pohoda", ref: "Pohoda", who: "", note: "", amount: null, withVat: true, href: "/trucking?tab=haulierInvoices&view=notInPohoda" },
    tags: [tag(false, "notInPohoda", `${documents(late.length)} approved ${POHODA_WORKING_DAYS} working days ago or more, not in Pohoda`)],
    amounts: { notInPohoda: late.map(gross) },
    count: late.length,
    order: "",
  };
}

/** An exception charged to the customer and not closed: it keeps its consignment from being billed. */
export function exceptionItem(
  e: { id: string; amount: number | null; currency: "CZK" | "EUR"; decidedAt: Date | null; consignmentId: string },
  c: { ref: string; customerName: string; cancelledAt: Date | null } | undefined,
  what: string,
  { today, holidays }: MoneyDays,
): MoneyItem {
  const since = e.decidedAt && businessDay(e.decidedAt);
  const waits = !since || waitedWorkingDays(since, EXCEPTION_ATTENTION_WORKING_DAYS, today, holidays);
  return {
    row: {
      id: `exception:${e.id}`,
      ref: c?.ref ?? "",
      who: c?.customerName ?? "",
      note: what,
      amount: e.amount === null ? null : { amount: e.amount, currency: e.currency },
      withVat: false,
      href: `/trucking/consignments/${e.consignmentId}`,
    },
    tags: waits ? [tag(false, "exceptionCharged", `Charged to the customer${since ? ` ${formatDay(since)}` : ""}, not closed${c?.cancelledAt ? ", and its consignment is cancelled" : ": it holds Ready to bill"}`)] : [],
    order: since ?? "",
  };
}

/** A buy price changed after the order went out, as its event tells it. */
export interface PriceChange {
  eventId: string;
  at: Date;
  /** Who changed it */
  byName: string;
  ref: string;
  haulierName: string;
  reason: string;
  before: TruckingMoneyAmount | null;
  after: TruckingMoneyAmount;
  href: string;
}

const money = (a: TruckingMoneyAmount) => `${a.amount.toLocaleString("en-GB")} ${a.currency}`;

export function repricedItem(p: PriceChange, { today }: MoneyDays): MoneyItem {
  const day = businessDay(p.at);
  return {
    row: { id: `price:${p.eventId}`, ref: p.ref, who: p.haulierName, note: [p.byName, p.reason].filter(Boolean).join(": "), amount: p.after, withVat: false, href: p.href },
    tags: addDays(day, REPRICED_SHOWN_DAYS) > today ? [tag(false, "repriced", `Price changed after the order, ${formatDay(day)}${p.before ? `: ${money(p.before)} → ${money(p.after)}` : ""}`)] : [],
    // Two changes of one price are two changes, not two prices to add up: the tile only counts them.
    amounts: { repriced: [] },
    // The latest first.
    order: String(9e15 - p.at.getTime()),
  };
}

const monthOfDay = (day: string) => day.slice(0, 7);
const firstOf = (month: string) => `${month}-01`;
/** The month `n` months from this one. */
const monthPlus = (month: string, n: number): string => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1 + n, 1)).toISOString().slice(0, 7);
};
/** The n-th working day of a month. */
const workingDayOf = (month: string, n: number, holidays: readonly string[]) => addWorkingDays(addDays(firstOf(month), -1), n, holidays);
export const monthBefore = (month: string) => monthPlus(month, -1);
/** The day the app closes the month's haulier accrual when no manager has (Owl Council 4, K9). */
export const accrualClosesOn = (month: string, holidays: readonly string[]) => workingDayOf(monthPlus(month, 1), MONTH_CLOSE_WORKING_DAY, holidays);

/** An internal billing month not closed yet. */
export function internalMonthItem(m: { month: string; amount: number; notPriced: number }, { today, holidays }: MoneyDays): MoneyItem {
  const tags: MoneyItem["tags"] = [];
  if (today >= workingDayOf(monthPlus(m.month, 1), MONTH_CLOSE_WORKING_DAY, holidays)) tags.push(tag(true, "internalMonth", "Over and not closed"));
  if (m.notPriced) tags.push(tag(false, "internalMonth", `${m.notPriced} charge${m.notPriced === 1 ? "" : "s"} not priced`));
  return {
    row: { id: `month:${m.month}`, ref: monthName(m.month), who: "", note: "Internal billing", amount: { currency: "CZK", amount: m.amount }, withVat: false, href: `/trucking?tab=internalBilling&month=${m.month}` },
    tags,
    order: m.month,
  };
}

/** The month whose haulier costs are accrued now, and whether it is being closed: the last and the first working days of a month. */
export function monthEndOf({ today, holidays }: MoneyDays): { month: string; closing: boolean; closesOn: string | null } {
  const month = monthOfDay(today);
  if (today <= workingDayOf(month, MONTH_END_WORKING_DAYS, holidays)) {
    const over = monthPlus(month, -1);
    return { month: over, closing: true, closesOn: accrualClosesOn(over, holidays) };
  }
  let last = firstOf(monthPlus(month, 1));
  for (let i = 0; i < MONTH_END_WORKING_DAYS; i++) last = previousWorkingDay(last, holidays);
  return { month, closing: today >= last, closesOn: null };
}

export function monthEndFigure({ rows, unpriced, closed }: { rows: readonly AccrualRow[]; unpriced: number; closed: boolean }, about: Pick<TruckingMoneyMonthEnd, "month" | "closing" | "closesOn">): TruckingMoneyMonthEnd {
  const of = (state: AccrualState) => figureOf(rows.filter((r) => accrualState(r) === state));
  return { ...about, unpriced, closed, noInvoice: of("NONE"), waiting: of("WAITING"), approved: of("APPROVED") };
}

/** The month's costs to accrue: one row while the month is being closed, until it is. */
export function monthEndItem(m: TruckingMoneyMonthEnd): MoneyItem | null {
  const states = [m.noInvoice, m.waiting, m.approved];
  const count = states.reduce((n, s) => n + s.count, 0);
  if (!m.closing || m.closed || !(count || m.unpriced)) return null;
  const note = [
    m.noInvoice.count && `${m.noInvoice.count} without a haulier invoice`,
    m.waiting.count && `${m.waiting.count} with an invoice to approve`,
    m.approved.count && `${m.approved.count} approved, not in Pohoda`,
    m.unpriced && `${m.unpriced} done without a price, not accrued`,
    m.closesOn && `the app closes the month on ${formatDay(m.closesOn)} if nobody does`,
  ].filter(Boolean);
  const sums = sumsOf(states.flatMap((s) => s.sums));
  return {
    row: { id: "monthEnd", ref: monthName(m.month), who: "", note: note.join(" · "), amount: null, withVat: false, href: `/trucking?tab=reports&month=${m.month}` },
    tags: [tag(true, "monthEnd", `${m.closesOn ? "Month to close, haulier" : "Haulier"} costs to accrue: ${sums.length ? `${sums.map(money).join(", ")} without VAT` : "none with a price"}`)],
    amounts: { monthEnd: sums },
    count,
    order: "",
  };
}

/** The most rows a card carries; its count is always the whole. */
export const MONEY_ROW_LIMIT = 200;

/**
 * The two cards and the tiles. The tiles count everything, whatever the cards are narrowed to; `only` narrows the cards
 * before they are cut. `unread`: the signals whose part could not be read, null on their tile.
 */
export function moneyCards(
  items: readonly MoneyItem[],
  only: TruckingMoneySignal | null,
  unread: ReadonlySet<TruckingMoneySignal>,
): { signals: Record<TruckingMoneySignal, TruckingMoneyFigure | null>; urgent: TruckingMoneyList; attention: TruckingMoneyList } {
  const of = (kind: TruckingMoneySignal) => items.filter((i) => i.tags.some((t) => t.kind === kind));
  const signals = Object.fromEntries(
    MONEY_SIGNALS.map((kind) => {
      if (unread.has(kind)) return [kind, null];
      const own = of(kind);
      const amounts = own.flatMap((i) => i.amounts?.[kind] ?? (i.row.amount ? [i.row.amount] : []));
      return [kind, { count: own.reduce((n, i) => n + (i.count ?? 1), 0), sums: sumsOf(amounts) }];
    }),
  ) as Record<TruckingMoneySignal, TruckingMoneyFigure | null>;
  // Sorting is stable: among equals the cards keep this order.
  const rows = [...(only ? of(only) : items)].sort((a, b) => a.order.localeCompare(b.order) || a.row.ref.localeCompare(b.row.ref)).flatMap((i) => rankRow<TruckingMoneyRow>(i.row, i.tags) ?? []);
  const card = (pick: (r: RankedRow<TruckingMoneyRow>) => boolean) => cockpitCard(rows.filter(pick), MONEY_ROW_LIMIT, () => 0);
  return { signals, urgent: card((r) => r.urgent), attention: card((r) => !r.urgent) };
}

/** What a job's haulier invoices ask of a manager; null when nothing. */
export function jobInvoices(shipmentId: string, invoices: readonly HaulierInvoice[], { today, holidays }: MoneyDays): JobHaulierInvoices | null {
  const levels = invoices.filter((i) => i.status === "NEEDS_APPROVAL").map((i) => invoiceApprovalLevel(i, today, holidays));
  const out = {
    shipmentId,
    overdue: invoices.filter((i) => i.daysOverdue > 0).length,
    blocked: invoices.filter((i) => i.status === "BLOCKED").length,
    toApprove: levels.filter(Boolean).length,
    toApproveUrgent: levels.filter((l) => l === "urgent").length,
  };
  return out.overdue || out.blocked || out.toApprove ? out : null;
}
