import type { MasterJobLeftOver, MasterJobCostState, MasterJobSplitStanding } from "../interfaces/interfaces";
import { carriedCost, carriedOff, lineTooHigh, lineTotalCents, mayCarry, shareLine, type CarriedShare, type SplitHouse, type SplitLineInput } from "./masterJobSplit";

// What of a master job's costs no shipment carries now (Council Outlay 17, M2 and M3), and in one line how far its costs
// are (M1). Pure.

interface LeftOverLine extends SplitLineInput {
  id: string;
  category: string;
  description: string;
  estCurrency: string;
  realCurrency: string;
  invoiceNumber: string;
}

interface CarriedNow {
  /** Every share on a shipment now, billed or not, on the master job or not */
  written: readonly CarriedShare[];
  billed: ReadonlySet<string>;
  /** Which sides of a line a shipment has from elsewhere: that part is on it already (its quote, or Trucking) */
  elsewhere: (lineId: string, shipmentId: string) => { est: boolean; real: boolean };
  /** What the shipments have of a real cost by the estimates of their quotes, which count until a share replaces them */
  quoted?: readonly CarriedShare[];
}

const amountOf = (cents: number) => (cents / 100).toFixed(2);

/** What a line comes to, in cents: its real cost, else its estimate; null without either. */
const countedCents = (line: LeftOverLine): number | null => lineTotalCents(line.realAmount, line.realQty) ?? lineTotalCents(line.estAmount, line.estQty);

/** The part of the line that shipments have from elsewhere, and so never carry as a share. */
function coveredCents(line: LeftOverLine, houses: SplitHouse[], ofLine: readonly CarriedShare[], { billed, elsewhere }: CarriedNow): number {
  if (line.inSplit === false || lineTooHigh(line.estAmount, line.estQty) || lineTooHigh(line.realAmount, line.realQty)) return 0;
  const side = lineTotalCents(line.realAmount, line.realQty) != null ? "real" : "est";
  const carrying = new Set(ofLine.map((c) => c.shipmentId));
  const has = (shipmentId: string) => !carrying.has(shipmentId) && elsewhere(line.id, shipmentId)[side];
  const covered = (shipmentId: string) => ({ est: side === "est" && has(shipmentId), real: side === "real" && has(shipmentId) });
  const ofBilled = ofLine.filter((c) => billed.has(c.shipmentId));
  const split = shareLine(line, houses, { carried: ofBilled, billed, covered });
  if (split.onNobody > 0 || split.over > 0) return 0;
  const cents = (shares: typeof split.shares) => shares.reduce((sum, s) => sum + (lineTotalCents(s[side], null) ?? 0), 0);
  const left = countedCents(line)! - ofBilled.reduce((sum, c) => sum + carriedOff(line, c), 0);
  // What is not given to a shipment not billed is kept for the billed ones that have theirs from elsewhere.
  return left - cents(split.shares) + cents(split.shares.filter((s) => has(s.shipmentId)));
}

/**
 * What of each line is on no shipment now: a line out of the split, a split not processed (again), or a cost that came
 * once every shipment was billed. Below nothing, the shipments carry more than it costs. A cost counts as it does
 * everywhere - its real one, else its estimate.
 */
export function leftOverOf(lines: readonly LeftOverLine[], houses: SplitHouse[], now: CarriedNow): MasterJobLeftOver[] {
  const out: MasterJobLeftOver[] = [];
  const cancelled = new Set(houses.filter((h) => h.cancelled).map((h) => h.shipmentId));
  // A cancelled shipment counts with its real costs only, so an estimated part of it is in no other figure.
  const uncounted = (c: CarriedShare) => c.real == null && cancelled.has(c.shipmentId);
  for (const line of lines) {
    const total = countedCents(line);
    const real = lineTotalCents(line.realAmount, line.realQty) != null;
    const ofLine = now.written.filter((c) => c.lineId === line.id);
    const byQuote = real ? (now.quoted ?? []).filter((c) => c.lineId === line.id) : [];
    const worth = (list: readonly CarriedShare[]) => list.reduce((sum, c) => sum + carriedOff(line, c), 0);
    const lost = worth(ofLine.filter(uncounted));
    const carried = worth([...ofLine, ...byQuote]) - lost;
    // Those with the cost by their quote's estimate take no other part of it now, as a billed one.
    const asBilled = { ...now, billed: new Set([...now.billed, ...byQuote.map((c) => c.shipmentId)]) };
    const left = total === null ? -carried : total - carried - coveredCents(line, houses, [...ofLine, ...byQuote], asBilled);
    if (!left) continue;
    const billed = ofLine.filter((c) => now.billed.has(c.shipmentId));
    const why = (): MasterJobLeftOver["why"] => {
      if (total === null || Math.sign(left) !== Math.sign(total)) return "over";
      if (line.inSplit === false) return "not_in_split";
      // Processing the split takes nothing off a billed shipment, a cancelled one either.
      if (left === worth(billed.filter(uncounted))) return "nobody";
      return shareLine(line, houses, { carried: billed, billed: now.billed, quoted: byQuote.filter((c) => now.billed.has(c.shipmentId)) }).onNobody > 0 ? "nobody" : "not_processed";
    };
    out.push({ lineId: line.id, category: line.category, description: line.description, amount: amountOf(left), currency: real ? line.realCurrency : line.estCurrency, estimate: !real, why: why() });
  }
  // A line deleted since: a shipment that still carries a part of it carries it for nothing.
  const known = new Set(lines.map((l) => l.id));
  const gone = new Map<string, MasterJobLeftOver & { cents: number }>();
  for (const c of now.written) {
    if (known.has(c.lineId) || uncounted(c)) continue;
    const { amount, currency } = carriedCost(c);
    const key = `${c.lineId} ${currency}`;
    const cents = (gone.get(key)?.cents ?? 0) - (lineTotalCents(amount, null) ?? 0);
    gone.set(key, { lineId: c.lineId, category: "", description: "", amount: amountOf(cents), currency, estimate: c.real == null, why: "deleted", cents });
  }
  for (const { cents, ...left } of gone.values()) if (cents) out.push(left);
  return out;
}

/** A cost whose supplier's invoice is in: it has the number and its real amount. */
const invoiced = (line: LeftOverLine): boolean => !!line.invoiceNumber.trim() && lineTotalCents(line.realAmount, line.realQty) !== null;

/**
 * How far a master job's costs are. A line with nothing filled in yet is no cost that waits for an invoice. `leftOver`:
 * what no shipment carries (leftOverOf); an estimate without shipments yet only waits for them.
 */
export function costStateOf(
  masterJobId: string,
  lines: readonly LeftOverLine[],
  split: MasterJobSplitStanding,
  houses: readonly SplitHouse[],
  billed: ReadonlySet<string>,
  leftOver: readonly Pick<MasterJobLeftOver, "why" | "estimate">[],
): MasterJobCostState {
  const costs = lines.filter((l) => !!l.invoiceNumber.trim() || !!countedCents(l));
  const counted = houses.filter((h) => !h.cancelled);
  return {
    masterJobId,
    costs: costs.length,
    invoicesMissing: costs.filter((l) => !invoiced(l)).length,
    split,
    notShared: leftOver.some((l) => (l.why === "nobody" && (counted.some(mayCarry) || !l.estimate)) || l.why === "over" || l.why === "deleted"),
    shipments: counted.length,
    billed: counted.filter((h) => billed.has(h.shipmentId)).length,
  };
}
