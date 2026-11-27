import { APIError } from "encore.dev/api";

// What a manager does with a haulier invoice that asks more than we expected (Owl Council 3, F8): pass
// it on to the customer (recharge, under its own charge code), claim it back from the haulier (a credit
// note is asked for), or absorb it. Asked on approval whenever a line is above its expected cost, so an
// extra charge is never paid without someone deciding who carries it.

export type DifferenceAction = "RECHARGE" | "CLAIM" | "ABSORB";
export const DIFFERENCE_ACTIONS: readonly DifferenceAction[] = ["RECHARGE", "CLAIM", "ABSORB"];

export const DIFFERENCE_ACTION_LABEL: Record<DifferenceAction, string> = {
  RECHARGE: "recharged to the customer",
  CLAIM: "claimed back from the haulier",
  ABSORB: "absorbed",
};

/** The road charge codes a recharge may go under (lib/chargeCodes). */
export const RECHARGE_CODES: readonly string[] = ["road_freight", "road_fuel", "road_toll", "waiting_time", "road_dangerous_goods", "redelivery", "tail_lift", "remote_area"];

export interface DifferenceDecision {
  action: DifferenceAction;
  /** A recharge's charge code; null otherwise */
  chargeCode: string | null;
  /** The sum of the lines above their expected cost, in the invoice's currency */
  amount: number;
  currency: "CZK" | "EUR";
  by: string;
  /** ISO */
  at: string;
}

export interface DifferenceInput {
  action?: unknown;
  chargeCode?: unknown;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The lines above their expected cost, with by how much (cent noise ignored). */
export function linesAbove<L extends { invoiced: number; expected: number }>(lines: L[]): { line: L; above: number }[] {
  return lines.map((line) => ({ line, above: round2(line.invoiced - line.expected) })).filter((x) => x.above >= 0.01);
}

/** The decision as asked: none when nothing is above, else one of the three (a recharge with its code). */
export function cleanDifference(input: DifferenceInput | null | undefined, above: number): { action: DifferenceAction; chargeCode: string | null } | null {
  if (above < 0.01) return null;
  const action = input?.action;
  if (typeof action !== "string" || !(DIFFERENCE_ACTIONS as readonly string[]).includes(action)) {
    throw APIError.invalidArgument("The invoice asks more than expected: say whether it is recharged to the customer, claimed back from the haulier or absorbed");
  }
  if (action !== "RECHARGE") return { action: action as DifferenceAction, chargeCode: null };
  const code = typeof input?.chargeCode === "string" ? input.chargeCode : "";
  if (!RECHARGE_CODES.includes(code)) throw APIError.invalidArgument("Choose the charge code the customer is recharged under");
  return { action: "RECHARGE", chargeCode: code };
}
