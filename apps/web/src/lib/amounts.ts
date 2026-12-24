import { formatAmount, round2 } from "@/lib/money";

// Money per currency for Finance's pages (Accounts Payable, Accounts Receivable): one figure per currency, never
// converted, never added into one grand total across currencies.

/** One amount in its own currency. */
export interface CurrencyAmount {
  currency: string;
  amount: number;
}

/** A list of amounts, one per currency. */
export type Amounts = CurrencyAmount[];

/** "1,200 EUR · 300 USD"; "—" for none. Never converted, never one grand total (D3, the page). */
export function amountsText(amounts: readonly CurrencyAmount[]): string {
  return amounts.length ? amounts.map((a) => formatAmount(a.amount, a.currency)).join(" · ") : "—";
}

/** Amounts per currency added up, largest first (as the server orders them). */
export function sumAmounts(lists: readonly (readonly CurrencyAmount[])[]): Amounts {
  const sums = new Map<string, number>();
  for (const list of lists) for (const a of list) sums.set(a.currency, round2((sums.get(a.currency) ?? 0) + a.amount));
  return [...sums.entries()].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || a.currency.localeCompare(b.currency));
}

/**
 * An amounts cell as its column filter searches it: as shown ("12,100 CZK"), then without the thousands commas and with
 * spaces for them, each with a typed minus beside the printed one - so "12100", "12 100" and "-500" find it too.
 */
export function amountSearchText(shown: string): string {
  const forms = [shown, shown.replace(/(\d),(?=\d{3})/g, "$1"), shown.replace(/(\d),(?=\d{3})/g, "$1 ")];
  return [...new Set(forms.flatMap((f) => [f, f.replace(/\u2212/g, "-")]))].join(" | ");
}
