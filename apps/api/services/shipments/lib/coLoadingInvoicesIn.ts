// A manager's "All invoices are in" of one box cost of a Co-Loading sailing (Review 2 money M2, the
// owner's answer "Yes, add the tick"): when it is offered, what is wrong with what was sent, and how
// the sailing's record of changes words it. Whether it holds, and what it does to the accruals, is
// lib/coLoadingBooked boxBooked. Pure.

import type { BoxCostBooking, BoxCostKind, MoneyIn } from "../interfaces/interfaces";
import { byCurrency } from "./coLoadingBooked";
import { BOX_COST_KINDS, BOX_COST_LABEL } from "./coLoadingBoxCosts";

const MAX_AMOUNT = 999_999_999.99;

export const isBoxCostKind = (kind: unknown): kind is BoxCostKind => typeof kind === "string" && (BOX_COST_KINDS as readonly string[]).includes(kind);

/** The invoiced amounts the person saw, checked: each a currency and an amount with at most two decimals; or what is wrong. */
export function invoicedSent(list: readonly { currency: unknown; amount: unknown }[]): { amounts: MoneyIn[] } | { error: string } {
  const out: MoneyIn[] = [];
  for (const m of list) {
    const currency = typeof m.currency === "string" ? m.currency.trim().toUpperCase() : "";
    const amount = m.amount;
    if (!/^[A-Z]{3}$/.test(currency)) return { error: "Give each invoiced amount with its currency." };
    if (typeof amount !== "number" || !Number.isFinite(amount) || Math.abs(amount) > MAX_AMOUNT || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6)
      return { error: "Give each invoiced amount as a number with at most two decimals." };
    out.push({ currency, amount });
  }
  return { amounts: byCurrency(out) };
}

/**
 * Why "All invoices are in" cannot be ticked (`confirmed`) or taken back on this cost, or null. It is
 * offered only on a cost with an invoice and something still to accrue - invoiced far below its estimate,
 * or with estimates still on its Master Job (both "part") - or one invoiced partly through a house's own
 * line (`ownInvoiced`), or invoiced beside lines of it on the shipments' own Costs (`alsoOwn`), which
 * stays on the list to be checked until a manager says its invoices are all in; and on a ticked cost, to take it back. A tick whose invoices changed since (lapsed) may be ticked
 * again, or taken back.
 */
export function invoicesInRefusal(cost: Pick<BoxCostBooking, "kind" | "state" | "booked" | "invoicesIn" | "ownInvoiced"> & Partial<Pick<BoxCostBooking, "alsoOwn">>, confirmed: boolean): string | null {
  const label = BOX_COST_LABEL[cost.kind];
  if (!confirmed) return cost.invoicesIn ? null : `"All invoices are in" is not ticked for ${label}: there is nothing to take back.`;
  // Named: a colleague may have ticked it while this person's list was open (COL-2766).
  if (cost.invoicesIn && !cost.invoicesIn.lapsed) return `"All invoices are in" was ticked already for ${label} by ${cost.invoicesIn.byName || "someone else"}.`;
  if (cost.booked.length === 0) return `${label} has no invoice yet: tick "All invoices are in" once its invoices are in.`;
  if (cost.state !== "part" && cost.ownInvoiced.length === 0 && !(cost.alsoOwn ?? []).some((m) => m.amount !== 0)) return `Nothing more of ${label} is accrued: there is nothing to tick.`;
  return null;
}

const money = (m: MoneyIn) => `${m.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${m.currency}`;

/** Amounts in words, each currency as booked: "1,850.00 USD + 9,000.00 CZK"; "nothing" for none. */
export const amountsWords = (list: readonly MoneyIn[]): string => (list.length === 0 ? "nothing" : byCurrency(list).map(money).join(" + "));

/** The note the sailing's record of changes keeps of a tick: the cost and what its invoices came to - "Ocean Freight: invoices 1,850.00 USD". */
export const invoicesInNote = (kind: BoxCostKind, invoiced: readonly MoneyIn[]): string => `${BOX_COST_LABEL[kind]}: invoices ${amountsWords(invoiced)}`;
