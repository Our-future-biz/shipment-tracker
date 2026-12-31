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

/** What a save sends, and what it says the dialog showed: costs with no amount and no note at all are none. */
export function moneyRequest(form: MoneyForm): { defaultBoxCosts: MoneyLine[] | null; minEarningPerWm: number | null } {
  const lines = MONEY_KINDS.map((kind) => form[kind]);
  return { defaultBoxCosts: lines.some((l) => l.amount !== null || l.note.trim() !== "") ? lines : null, minEarningPerWm: form.floor };
}

export const COST_MAX = 99_999_999.99;
export const FLOOR_MAX = 99_999.99;

/** Why these three costs cannot be saved, in the server's words (api checkBoxCosts), or null: a service's defaults and a container's own costs alike. */
export function costsProblem(form: Record<BoxCostKind, MoneyLine>): string | null {
  for (const kind of MONEY_KINDS) {
    const { amount } = form[kind];
    if (amount !== null && amount < 0) return `${BOX_COST_LABEL[kind]}: give an amount of 0 or more.`;
    if (amount !== null && amount > COST_MAX) return `${BOX_COST_LABEL[kind]}: the amount is too large.`;
  }
  return null;
}

/** Why these settings cannot be saved, in the server's words (api checkBoxCosts, cleanServiceMoney), or null: said, never saved as another figure. */
export function moneyProblem(form: MoneyForm): string | null {
  const costs = costsProblem(form);
  if (costs) return costs;
  if (form.floor !== null && form.floor <= 0) return "The minimum earning per W/M must be more than 0, or left empty for none.";
  return form.floor !== null && form.floor > FLOOR_MAX ? "The minimum earning per W/M is too large." : null;
}

/** A cost a colleague changed meanwhile, as it is now: "Ocean Freight is now 2,100 USD (tariff)". */
export const costNowWords = (l: MoneyLine): string => `${BOX_COST_LABEL[l.kind]} is now ${l.amount === null ? "not set" : fmtMoney(l.amount, l.currency)}${l.note ? ` (${l.note})` : ""}`;

/** A setting a colleague changed meanwhile, as it is now. */
export const moneyNowWords = (now: MoneyForm, key: keyof MoneyForm): string =>
  key === "floor" ? `Minimum earning per W/M is now ${now.floor === null ? "none" : fmtMoney(now.floor)}` : costNowWords(now[key]);
