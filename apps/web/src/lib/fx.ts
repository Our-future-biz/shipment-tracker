"use client";

import { useMemo } from "react";
import { ratesReadState, useFxRatesToday } from "@/hooks/useFx";

/**
 * Today's ČNB rates (CZK per 1 unit; CZK itself is 1), for showing amounts in other
 * currencies across the app. Invoices themselves use the ČNB rate of their DUZP (on the
 * server); this is "today's" picture.
 */

/** CZK per 1 unit of a currency; CZK itself is 1, a currency without a rate is absent (never 1). */
export type Rates = Record<string, number>;

/**
 * Converts between currencies through CZK; null when either side has no rate. An amount already in
 * the target currency needs no rate: it stays as it is even when no rates are in (CDB-1329).
 */
export function convert(amount: number, from: string, to: string, rates: Rates): number | null {
  if ((from || "CZK") === (to || "CZK")) return amount;
  const f = !from || from === "CZK" ? 1 : rates[from];
  const t = !to || to === "CZK" ? 1 : rates[to];
  if (!f || !t) return null;
  return (amount * f) / t;
}

/**
 * Today's ČNB rates (the same query quotes use). `fixingLabel` names the fixing used. Until they are
 * in (`isLoading`), or when they could not be loaded (`isError`), `rates` knows only CZK: an amount in
 * another currency then has no rate, though ČNB publishes one.
 */
export function useLatestRates() {
  const query = useFxRatesToday();
  const { data } = query;
  const { isLoading, isError } = ratesReadState(query);
  const rates = useMemo<Rates>(
    () => ({ CZK: 1, ...Object.fromEntries((data?.rates ?? []).map((r) => [r.currency, r.rate])) }),
    [data?.rates],
  );
  const fixing = data?.fixingDate ? `ČNB ${data.fixingDate.split("-").reverse().join(".")}` : "";
  return { rates, fixingLabel: fixing, isLoading, isError };
}
