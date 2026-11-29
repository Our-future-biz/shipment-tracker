import type { interfaces } from "@/lib/api/client";
import type { TripDetail } from "@/hooks/useTruckingConsignments";
import { formatAmount } from "@/lib/money";

// A truck that did not run as booked (Owl Council 3, R7 · H6): what the haulier and the customer are
// charged, as the trip's Charges dialog types it and the trip shows it.

type Currency = "CZK" | "EUR";

export interface ChargesDraft {
  haulierAmount: number | null;
  haulierCurrency: Currency;
  customerAmount: number | null;
  customerCurrency: Currency;
  reason: string;
}

/** The dialog's start: what was recorded, else nothing in the trip's currency. */
export function chargesDraft(trip: Pick<TripDetail, "charges" | "buy">): ChargesDraft {
  const cur: Currency = trip.buy?.currency ?? "CZK";
  const ch = trip.charges;
  return {
    haulierAmount: ch?.haulier?.amount ?? null,
    haulierCurrency: ch?.haulier?.currency ?? cur,
    customerAmount: ch?.customer?.amount ?? null,
    customerCurrency: ch?.customer?.currency ?? cur,
    reason: "",
  };
}

const positive = (n: number | null) => n !== null && Number.isFinite(n) && n > 0;

/** What stops a save, in words (the server checks the same). */
export function chargesProblems(d: ChargesDraft, kind: interfaces.TripChargeKind, buyCurrency: Currency | null): string[] {
  const out: string[] = [];
  if (d.haulierAmount !== null && !positive(d.haulierAmount)) out.push("The haulier's charge must be above 0, or left empty");
  if (d.customerAmount !== null && !positive(d.customerAmount)) out.push("The customer's charge must be above 0, or left empty");
  if (kind === "RETURNED" && d.haulierAmount !== null && buyCurrency && d.haulierCurrency !== buyCurrency) out.push(`The haulier's return charge is added to its price: give it in ${buyCurrency}`);
  if (d.reason.trim().length < 3) out.push("Give a reason (3 characters or more)");
  return out;
}

export function chargesRequest(d: ChargesDraft, version: number) {
  return {
    haulier: d.haulierAmount !== null ? { amount: d.haulierAmount, currency: d.haulierCurrency } : null,
    customer: d.customerAmount !== null ? { amount: d.customerAmount, currency: d.customerCurrency } : null,
    reason: d.reason.trim(),
    version,
  };
}

const money = (m: interfaces.ChargeMoney) => formatAmount(m.amount, m.currency);

/** "Cancellation charge: haulier 3,500 CZK (instead of its price), customer 4,000 CZK". */
export function chargesLine(ch: interfaces.TripCharges): string {
  const haulier = ch.haulier ? `haulier ${money(ch.haulier)} ${ch.kind === "CANCELLED" ? "(instead of its price)" : "(on top of its price)"}` : "nothing from the haulier";
  const customer = ch.customer ? `customer ${money(ch.customer)}` : "nothing to the customer";
  return `${ch.kind === "CANCELLED" ? "Cancellation charge" : "Return to sender"}: ${haulier}, ${customer}`;
}
