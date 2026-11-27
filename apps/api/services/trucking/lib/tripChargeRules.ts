import { APIError } from "encore.dev/api";
import type { ChargeCurrency, TripChargeKind } from "./tripCharges";

// What a manager types for a trip's charges (Owl Council 3, R7 · H6), checked. Kept apart from
// lib/tripCharges so the cost-line helpers that use the charges stay free of the server runtime.

const MAX_REASON = 500;
const MAX_AMOUNT = 1_000_000;
const bad = (message: string) => APIError.invalidArgument(message);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** A charge as typed: { amount, currency } or nothing. */
export interface ChargeInput {
  amount?: unknown;
  currency?: unknown;
}

function cleanMoney(v: ChargeInput | null | undefined, what: string): { amount: number; currency: ChargeCurrency } | null {
  if (v === null || v === undefined) return null;
  const amount = typeof v.amount === "number" ? v.amount : Number.NaN;
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) {
    throw bad(`${what}: an amount above 0, with at most 2 decimals`);
  }
  if (v.currency !== "CZK" && v.currency !== "EUR") throw bad(`${what}: CZK or EUR`);
  return { amount: round2(amount), currency: v.currency };
}

/**
 * The charges as they are saved: at least one of the two, the reason, and the rules - the haulier's
 * part of a return in the trip's own currency (it is added to the price), nothing for the customer of
 * a job billed internally (the internal statement has its own lines).
 */
export function cleanCharges(
  input: { haulier?: ChargeInput | null; customer?: ChargeInput | null; reason?: unknown },
  ctx: { kind: TripChargeKind; buyCurrency: ChargeCurrency | null; internal: boolean },
): { haulier: { amount: number; currency: ChargeCurrency } | null; customer: { amount: number; currency: ChargeCurrency } | null; reason: string } {
  const haulier = cleanMoney(input.haulier, "The haulier's charge");
  const customer = cleanMoney(input.customer, "The customer's charge");
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 3 || reason.length > MAX_REASON) throw bad(`Give a reason for the charges (3 to ${MAX_REASON} characters)`);
  if (ctx.kind === "RETURNED" && haulier && ctx.buyCurrency && haulier.currency !== ctx.buyCurrency) {
    throw bad(`The haulier's return charge is added to its price: give it in ${ctx.buyCurrency}`);
  }
  if (customer && ctx.internal) throw bad("The job is billed internally: charge the customer on the internal statement, not here");
  return { haulier, customer, reason };
}

