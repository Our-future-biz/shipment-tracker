// "Set costs" of one container as its dialog holds them: one line per cost, each with what the dialog showed
// (_lib/meanwhile). Pure, so it is tested without React.

import type { interfaces } from "@/lib/api/client";
import { round2 } from "@/lib/money";
import type { BoxCostKind } from "./earnings";
import type { Edited } from "./meanwhile";
import { MONEY_KINDS, type MoneyLine } from "./serviceMoney";

export type BoxCostForm = Record<BoxCostKind, MoneyLine>;

/** A container's stored costs as the dialog shows them; a cost not among them is not set. */
export function boxCostForm(lines: readonly interfaces.BoxCostLine[]): BoxCostForm {
  const line = (kind: BoxCostKind): MoneyLine => {
    const l = lines.find((c) => c.kind === kind);
    return { kind, amount: l?.amount ?? null, currency: l?.currency ?? "EUR", note: l?.note ?? "" };
  };
  return { origin: line("origin"), ocean: line("ocean"), destination: line("destination") };
}

/** Whether an amount or its currency was changed: a note alone needs no reason. */
export const figuresChanged = ({ form, shown }: Edited<BoxCostForm>): boolean =>
  MONEY_KINDS.some((k) => form[k].amount !== shown[k].amount || (form[k].amount !== null && form[k].currency !== shown[k].currency));

/** Something to save: not where only the currency of a cost with no amount differs, which the server keeps nothing of (CO31-2193). */
export const costsChanged = (e: Edited<BoxCostForm>): boolean => figuresChanged(e) || MONEY_KINDS.some((k) => e.form[k].note.trim() !== e.shown[k].note);

/**
 * What a save sends: the costs, and with them what the dialog showed, so one over a colleague's change is refused.
 * Rounded as the field itself does once it is left: Enter sends the amount while it is still being typed (CO31-2075).
 */
export const costsRequest = ({ form, shown }: Edited<BoxCostForm>): { lines: MoneyLine[]; expected: MoneyLine[] } => ({
  lines: MONEY_KINDS.map((k) => ({ ...form[k], amount: form[k].amount === null ? null : round2(form[k].amount), note: form[k].note.trim() })),
  expected: MONEY_KINDS.map((k) => shown[k]),
});
