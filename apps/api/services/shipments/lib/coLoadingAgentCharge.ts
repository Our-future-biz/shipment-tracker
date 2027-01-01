import { boxKindOf } from "../../../lib/coLoadingBoxKind";
import { isChargeCode } from "../../../lib/chargeCodes";
import type { AgentCharge, AgentChargesLogEntry, AgentMoneyCharge } from "../interfaces/interfaces";
import type { BoxCostKind } from "../interfaces/interfaces";
import type { AgentLineChange } from "../../invoicing/interfaces/interfaces";
import { AMOUNT_MAX, CURRENCIES, TEXT_MAX } from "./coLoadingBooking";

// The money between us and a handling agent (Council Outlay 18, step 9): its own charges to us (M3), what is kept of a
// booking's amounts (M2), and how our later changes of them are read to it. Pure.

export interface OwnChargeInput {
  code: string;
  what: string;
  amount: number;
  currency: string;
}

/** The agent's charge to us, checked: ready to keep, or why not. */
export function checkOwnCharge(input: OwnChargeInput): { charge: OwnChargeInput } | { error: string } {
  if (!isChargeCode(input.code)) return { error: "Pick the charge from the list." };
  const what = input.what.trim().replace(/\s+/g, " ");
  if (!what) return { error: "Say what the charge is for." };
  if (what.length > TEXT_MAX) return { error: `Keep what it is for to ${TEXT_MAX} characters.` };
  if (!Number.isFinite(input.amount) || input.amount <= 0) return { error: "Give an amount above 0." };
  if (input.amount > AMOUNT_MAX) return { error: "The amount is too large." };
  const amount = Math.round(input.amount * 100) / 100;
  if (Math.abs(amount - input.amount) > 1e-6) return { error: "Give the amount with at most two decimals." };
  const currency = input.currency.trim().toUpperCase();
  if (!CURRENCIES.includes(currency)) return { error: "Pick a currency." };
  return { charge: { code: input.code, what, amount, currency } };
}

/** The box cost an agent's charge for the box belongs to when its code says nothing: an import service's agent works at the origin, an export one's at the destination. */
export const boxKindOfAgent = (direction: string): BoxCostKind => (direction === "import" ? "origin" : "destination");

/**
 * The box cost an agent's charge for the box goes into, by its charge code (Council Outlay 19, F1): the very rule the
 * supplier's invoice is sorted by later (lib/coLoadingBoxKind), so the estimate and its invoice meet under one cost -
 * ocean freight under Ocean Freight, the work at each end under that end. "extra" for what a box estimate never
 * includes (storage, demurrage, an inspection, customs work). The manager may pick another cost.
 */
export const boxKindOfCharge = (code: string, service: { direction: string; mode: string }): BoxCostKind | "extra" => boxKindOf(code, service.direction, service.mode);

/** Why a charge for the box is not written into a box cost unasked, or null: an extra goes there only when a manager picks the cost. */
export const extraChargeRefusal = (goesTo: BoxCostKind | "extra", picked: string | undefined): string | null =>
  goesTo === "extra" && !picked ? "This charge is an extra (storage, demurrage, an inspection or customs work): a box's costs never include it. Refuse it and enter it on the Master Job, or pick the box cost it goes into all the same." : null;

/** Whether this is one of a box's three costs. */
export const isBoxCostKind = (kind: string): kind is BoxCostKind => kind === "origin" || kind === "ocean" || kind === "destination";

const NOTE_MAX = 200;
type BoxCost = { amount: number | null; currency: string; note: string };

/** The box cost once the charge is accepted: added to what stands there, or in its place. Another currency can't be added up. */
export function boxCostWith(now: BoxCost | null, charge: { what: string; amount: number; currency: string }, how: "add" | "replace"): { cost: BoxCost } | { error: string } {
  const adds = how === "add" && now !== null && now.amount !== null;
  if (adds && now.currency !== charge.currency) return { error: `The box cost there is in ${now.currency} and the agent's charge in ${charge.currency}: they can't be added up. Put it in its place, or enter the box cost yourself.` };
  const note = [adds ? now.note : "", `Agent: ${charge.what}`].filter(Boolean).join("; ");
  return { cost: { amount: Math.round(((adds ? now.amount! : 0) + charge.amount) * 100) / 100, currency: charge.currency, note: note.length > NOTE_MAX ? `${note.slice(0, NOTE_MAX - 1)}…` : note } };
}

const sameCharges = (a: readonly AgentCharge[], b: readonly AgentCharge[]) =>
  a.length === b.length && a.every((c, i) => c.type === b[i]!.type && c.what === b[i]!.what && c.amount === b[i]!.amount && c.currency === b[i]!.currency);

/** What is added to a booking's record of its amounts: nothing when they are as they were and nobody accepted them. */
export function logged(was: readonly AgentCharge[], now: AgentCharge[], by: { name: string; agent: boolean }, accepted = false, at = new Date()): AgentChargesLogEntry[] {
  if (sameCharges(was, now) && (!accepted || now.length === 0)) return [];
  return [{ at: at.toISOString(), byName: by.name, byAgent: by.agent, ...(accepted ? { accepted } : {}), charges: now }];
}

/** The booking's agreed amounts, each with what we made of it since. A change of a line nobody finds among them (agreed otherwise since) is left out. */
export function moneyCharges(charges: readonly AgentCharge[], changes: readonly AgentLineChange[]): AgentMoneyCharge[] {
  const left = [...changes];
  return charges.map((c) => {
    const at = left.findIndex((x) => x.type === c.type && x.what === c.what && x.amount === c.amount && x.currency === c.currency);
    const change = at < 0 ? null : left.splice(at, 1)[0]!;
    return { type: c.type, what: c.what, amount: c.amount, currency: c.currency, changed: change && { now: change.now, currency: change.nowCurrency, at: change.changedAt } };
  });
}

/** What is asked for together, by currency, with its CZK value; null where the currency has no rate. */
export function chargeTotals(charges: readonly AgentCharge[], rates: ReadonlyMap<string, number> | null): { currency: string; revenue: number; collectable: number; czk: number | null }[] {
  const by = new Map<string, { revenue: number; collectable: number }>();
  for (const c of charges) {
    const sum = by.get(c.currency) ?? { revenue: 0, collectable: 0 };
    sum[c.type] = Math.round((sum[c.type] + c.amount) * 100) / 100;
    by.set(c.currency, sum);
  }
  return [...by].map(([currency, sum]) => {
    const rate = currency === "CZK" ? 1 : rates?.get(currency);
    return { currency, ...sum, czk: rate ? Math.round((sum.revenue + sum.collectable) * rate) : null };
  });
}
