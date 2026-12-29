// A service's Money settings as their dialog holds them: the default box costs, one line per cost, and the
// minimum earning per W/M. Pure, so it is tested without React.

import type { interfaces } from "@/lib/api/client";
import { fmtMoney } from "@/lib/money";
import { BOX_COST_LABEL, type BoxCostKind } from "./earnings";

export const MONEY_KINDS: readonly BoxCostKind[] = ["origin", "ocean", "destination"];

export interface MoneyLine {
  kind: BoxCostKind;
  amount: number | null;
  currency: string;
  note: string;
}
export type MoneyForm = Record<BoxCostKind, MoneyLine> & { floor: number | null };

/** The stored settings as the dialog shows them; every field empty while there are none. */
export function moneyForm(money: interfaces.ServiceMoney | null | undefined): MoneyForm {
  const line = (kind: BoxCostKind): MoneyLine => {
    const l = money?.defaultBoxCosts?.find((c) => c.kind === kind);
    return { kind, amount: l?.amount ?? null, currency: l?.currency ?? "EUR", note: l?.note ?? "" };
  };
  return { origin: line("origin"), ocean: line("ocean"), destination: line("destination"), floor: money?.minEarningPerWm ?? null };
}

/** What a save sends, and what it says the dialog showed: costs with no amount at all are none, and so is a minimum of 0. */
export function moneyRequest(form: MoneyForm): { defaultBoxCosts: MoneyLine[] | null; minEarningPerWm: number | null } {
  const lines = MONEY_KINDS.map((kind) => form[kind]);
  return { defaultBoxCosts: lines.some((l) => l.amount !== null) ? lines : null, minEarningPerWm: form.floor && form.floor > 0 ? form.floor : null };
}

/** A setting a colleague changed meanwhile, as it is now: "Ocean Freight is now 2,100 USD (tariff)". */
export function moneyNowWords(now: MoneyForm, key: keyof MoneyForm): string {
  if (key === "floor") return `Minimum earning per W/M is now ${now.floor === null ? "none" : fmtMoney(now.floor)}`;
  const l = now[key];
  return `${BOX_COST_LABEL[key]} is now ${l.amount === null ? "not set" : fmtMoney(l.amount, l.currency)}${l.note ? ` (${l.note})` : ""}`;
}
