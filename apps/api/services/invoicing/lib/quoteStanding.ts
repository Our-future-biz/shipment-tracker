import { bringsCharge, chargeKey, filledIn, realCounts, type CostBuyRow } from "./jobCostTotals";
import { splitCents } from "./costSplit";
import { housesInSplit, lineTooHigh, lineTotalCents, splitWeights, type CarriedShare, type SplitHouse, type SplitLineInput } from "./masterJobSplit";

// How the estimates a shipment has from its quote stand beside the master job's costs (Council Outlay 17, R2). A quote's
// estimate counts until a share brings its charge's real cost (lib/jobCostTotals replacedEstimates). Until then it stands
// for the shipment's part of that charge, so the part is not counted beside it. Pure.

/** A quote's estimate that counts on its shipment. */
export interface QuoteEstimate {
  shipmentId: string;
  charge: string;
  cents: number;
  currency: string;
}

/** What the shipments have from their quotes, as their Costs Breakdowns are now. */
export interface QuoteStanding {
  /** The shipments priced from a quote */
  priced: ReadonlySet<string>;
  /** Their estimates that still count */
  estimates: readonly QuoteEstimate[];
  /** The charges a master job's share has brought on them (chargeOn) */
  brought: ReadonlySet<string>;
}

export type QuoteRow = CostBuyRow & { shipmentId: string };
type Line = SplitLineInput & { id: string; category: string; description: string; estCurrency: string; realCurrency: string };

/** A charge on a shipment, as one key. */
export const chargeOn = (shipmentId: string, charge: string) => `${shipmentId} ${charge}`;
const chargeOf = (line: Pick<Line, "category" | "description">) => chargeKey(line.category, line.description);

/** Read from the shipments' live rows: those copied from a quote, and the shares with a real cost. */
export function quoteStandingOf(rows: readonly QuoteRow[]): QuoteStanding {
  const brought = new Set(rows.filter(bringsCharge).map((r) => chargeOn(r.shipmentId, chargeKey(r.category, r.description))));
  const quoted = rows.filter((r) => !!r.sourceQuoteNumber && !r.sourceMasterJobRef);
  const estimates = quoted.flatMap((r): QuoteEstimate[] => {
    const charge = chargeKey(r.category, r.description);
    if (!charge || realCounts(r) || !filledIn(r.estAmount) || brought.has(chargeOn(r.shipmentId, charge))) return [];
    return [{ shipmentId: r.shipmentId, charge, cents: lineTotalCents(r.estAmount, r.estQty) ?? 0, currency: r.estCurrency }];
  });
  return { priced: new Set(quoted.map((r) => r.shipmentId)), estimates, brought };
}

const realOf = (line: Line) => lineTotalCents(line.realAmount, line.realQty);

/** The shipments that get a part of the line, each with its weight in it. */
function takersOf(line: Line, houses: SplitHouse[]): { ids: string[]; weights: number[] } {
  if (line.inSplit === false || lineTooHigh(line.estAmount, line.estQty) || lineTooHigh(line.realAmount, line.realQty)) return { ids: [], weights: [] };
  const inSplit = housesInSplit(line, houses);
  return { ids: inSplit.map((h) => h.shipmentId), weights: splitWeights(line.splitMethod, inSplit) };
}

/** The charges whose real cost the split brings onto the shipments it writes to. `keeps`: it has the line's cost from Trucking. */
export function chargesToBring<L extends Line>(lines: readonly L[], houses: SplitHouse[], keeps: (line: L, shipmentId: string) => boolean): Set<string> {
  return new Set(
    lines.flatMap((line) => {
      const charge = chargeOf(line);
      if (!charge || !((realOf(line) ?? -1) >= 0)) return [];
      const { ids, weights } = takersOf(line, houses);
      return ids.filter((id, i) => weights[i]! > 0 && !keeps(line, id)).map((id) => chargeOn(id, charge));
    }),
  );
}

/**
 * What the quotes' estimates stand for of the lines whose real cost is in, as shares the shipments carry: each estimate
 * over the lines of its charge the shipment has a part of, in the proportion of those parts. In another currency than
 * the lines it can't be compared, and stands for just its part. `has`: whether the shipment has the line already.
 */
export function quotedShares<L extends Line>(lines: readonly L[], houses: SplitHouse[], estimates: readonly QuoteEstimate[], has: (line: L, shipmentId: string) => boolean): CarriedShare[] {
  const byCharge = new Map<string, QuoteEstimate[]>();
  for (const e of estimates) {
    const key = chargeOn(e.shipmentId, e.charge);
    byCharge.set(key, [...(byCharge.get(key) ?? []), e]);
  }
  return [...byCharge.values()].flatMap((list) => {
    const [{ shipmentId, charge, currency }] = list as [QuoteEstimate];
    const parts = lines.flatMap((line) => {
      const [est, real] = [lineTotalCents(line.estAmount, line.estQty), realOf(line)];
      const total = real ?? est;
      if (chargeOf(line) !== charge || total === null || total < 0 || has(line, shipmentId)) return [];
      const { ids, weights } = takersOf(line, houses);
      const at = ids.indexOf(shipmentId);
      if (at < 0 || !(weights[at]! > 0)) return [];
      const partOf = (cents: number) => splitCents(cents, weights)[at]!;
      const basis = est !== null && line.estCurrency === currency ? partOf(est) : (real === null ? line.estCurrency : line.realCurrency) === currency ? partOf(total) : null;
      return [{ line, real, basis, part: partOf(total) }];
    });
    const cents = list.every((e) => e.currency === currency) ? list.reduce((sum, e) => sum + e.cents, 0) : null;
    const basis = parts.map((p) => p.basis ?? 0);
    const compared = cents !== null && cents >= 0 && parts.every((p) => p.basis !== null) && basis.some((b) => b > 0) ? splitCents(cents, basis) : null;
    return parts.flatMap(({ line, real, part }, i): CarriedShare[] => {
      if (real === null) return [];
      const none = { lineId: line.id, shipmentId, est: null, estCurrency: line.estCurrency, real: null, realCurrency: line.realCurrency };
      return [compared ? { ...none, est: (compared[i]! / 100).toFixed(2), estCurrency: currency } : { ...none, real: (part / 100).toFixed(2) }];
    });
  });
}
