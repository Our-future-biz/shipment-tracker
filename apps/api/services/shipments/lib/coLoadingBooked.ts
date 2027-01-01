// What of a Co-Loading sailing's box is invoiced, beside its estimate (Test Council S2-01, S2-03,
// S2-04): the one rule of the sailing's Earnings and of the month-end accrual list. Pure.
//
// - Invoiced ("booked") means the supplier's invoice is in: a real cost filled in, or the line is on a
//   supplier invoice. An estimate typed on the Master Job is not booked.
// - Read from the sailing's Master Job's own lines, not the houses' shares of them: a share follows its
//   line only when the split is processed again, and a house already invoiced to its customer never
//   gets it. The shipments' own lines of the box's kinds count only for a cost the Master Job has no
//   line of - where it has, they are named, as maybe entered twice - or, invoiced, toward a cost the
//   Master Job's invoices alone fall far short of (Review 2 money minor 1): its last invoice may be
//   booked on a house.
// - The Master Job's extras (demurrage, detention, storage, waiting, an inspection, customs) are no
//   part of the box estimate: left out of every figure, and named.
// - Each box cost - Origin Costs, Ocean Freight, Destination Costs, every container's together, as a
//   Master Job's lines name no container - is judged by itself: once invoiced, nothing of it is to
//   accrue and a difference from its estimate, of price or of rate, is only a variance - unless its
//   invoices are far below its estimate (Review money M1): one container's invoice, or one supplier's,
//   may be all that is in, and what it is short by is to accrue until the last one is in.
// - The estimates typed on the Master Job and on the shipments' own Costs are on Accounts Payable's
//   Expected list, which accrues them already: they are taken off what is to accrue here, at the
//   estimate's rates. The Master Job's are on it since 24 Dec 2026 (invoicing supplierInvoice.repository
//   MASTER_EXPECTED), its extras with them: until 28 Dec 2026 both lists accrued them.
// Everything is valued at the estimate's own rates (the departure day's ČNB rates), so a box invoiced
// at its estimate shows no difference whatever the rates did since.

import type { BoxBooked, BoxBookingLine, BoxCostBooking, BoxCostKind, EarningsAmount, MoneyIn, SailingBoxCosts } from "../interfaces/interfaces";
import { BOX_COST_KINDS, type BoxRates } from "./coLoadingBoxCosts";

const round2 = (v: number) => Math.round(v * 100) / 100 || 0;

/** Amounts added up by currency, to the cent, the currencies in order; a sum of 0 is kept while some amount was given (an invoice of 0 is one). */
export function byCurrency(amounts: readonly MoneyIn[]): MoneyIn[] {
  const sums = new Map<string, number>();
  for (const a of amounts) sums.set(a.currency, (sums.get(a.currency) ?? 0) + a.amount);
  return [...sums.entries()].map(([currency, amount]) => ({ currency, amount: round2(amount) })).sort((a, b) => a.currency.localeCompare(b.currency));
}

/** Whether two lists of amounts come to exactly the same in every currency, to the cent. */
export function sameAmounts(a: readonly MoneyIn[], b: readonly MoneyIn[]): boolean {
  const [x, y] = [byCurrency(a), byCurrency(b)];
  return x.length === y.length && x.every((m, i) => m.currency === y[i]!.currency && Math.round(m.amount * 100) === Math.round(y[i]!.amount * 100));
}

/**
 * A manager's "All invoices are in" of one box cost of the sailing (Review 2 money M2, the owner's answer "Yes, add the
 * tick"): who ticked it, when (ISO), and what the cost's invoices came to then, in each currency.
 */
export interface InvoicesInTick {
  kind: BoxCostKind;
  invoiced: MoneyIn[];
  byName: string;
  at: string;
  /** Its invoices were read as others before: it does not hold again when they come back to the same amounts. */
  lapsed?: boolean;
}

/** CZK for one unit of a currency at these rates; null where there is none. */
const rateOf = (currency: string, rates: BoxRates | null): number | null => (currency === "CZK" ? 1 : (rates?.rates.get(currency) ?? null));

/** Amounts valued in CZK, and in EUR, at these rates: those in a currency with no rate are left out and their currencies named. */
export function valueOf(amounts: readonly MoneyIn[], rates: BoxRates | null): { value: EarningsAmount; missing: string[] } {
  const missing = new Set<string>();
  let czk = 0;
  for (const a of amounts) {
    const rate = rateOf(a.currency, rates);
    if (rate === null) {
      if (a.amount !== 0) missing.add(a.currency);
    } else czk += a.amount * rate;
  }
  const eurRate = rateOf("EUR", rates);
  return { value: { czk: round2(czk), eur: eurRate ? round2(czk / eurRate) : null }, missing: [...missing].sort() };
}

/** The value of amounts, or null while one of them has no rate: a figure that leaves something out is not one to compare. */
const fullValue = (amounts: readonly MoneyIn[], rates: BoxRates | null): EarningsAmount | null => {
  const { value, missing } = valueOf(amounts, rates);
  return missing.length === 0 ? value : null;
};

const minus = (a: EarningsAmount, b: EarningsAmount): EarningsAmount => ({ czk: round2(a.czk - b.czk), eur: a.eur === null || b.eur === null ? null : round2(a.eur - b.eur) });

/**
 * `gross` less `covered` - what Accounts Payable's Expected list accrues already - currency by
 * currency: first in the same currency (1,700 EUR on Expected takes 1,700 EUR off an estimate in
 * EUR, whatever the rate), the rest at these rates. Never below 0. `notValued`: covered amounts in a
 * currency with no rate, which are not taken off.
 */
export function netOf(gross: readonly MoneyIn[], covered: readonly MoneyIn[], rates: BoxRates | null): { left: MoneyIn[]; notValued: string[] } {
  const left = new Map(byCurrency(gross).map((g) => [g.currency, g.amount]));
  const notValued = new Set<string>();
  let poolCzk = 0;
  for (const c of byCurrency(covered)) {
    const same = left.get(c.currency);
    const taken = same === undefined ? 0 : Math.min(same, c.amount);
    if (same !== undefined) left.set(c.currency, same - taken);
    const rest = c.amount - taken;
    if (rest <= 0) continue;
    const rate = rateOf(c.currency, rates);
    if (rate === null) notValued.add(c.currency);
    else poolCzk += rest * rate;
  }
  for (const [currency, amount] of left) {
    const rate = rateOf(currency, rates);
    if (poolCzk <= 0 || rate === null || amount <= 0) continue;
    const taken = Math.min(amount, poolCzk / rate);
    left.set(currency, amount - taken);
    poolCzk -= taken * rate;
  }
  return {
    left: [...left.entries()].map(([currency, amount]) => ({ currency, amount: round2(amount) })).filter((l) => l.amount > 0),
    notValued: [...notValued].sort(),
  };
}

/**
 * Why a Master Job a sailing's counted shipments are on is not read for its box (Review money minor 1):
 * it is another live sailing's own, or not every counted shipment is on it - or whether it is another
 * sailing's own could not be read, and so the box is not judged.
 */
export type MasterJobLeftOut = "other_sailing" | "not_all" | "not_read";

/**
 * The Master Job whose lines a sailing's box is read from: the sailing's own; else the one every
 * counted shipment of it is in - a Master Job made for the box on the Master Jobs page and never
 * linked to the sailing. Not one that is another live sailing's own (`ofSailings`: the Master Jobs
 * live sailings have as theirs), nor one some counted shipment is not in (Review money minor 1): a
 * house rolled on while still on the Master Job of the sailing it left would read that sailing's
 * invoices as this box's - its accrual cancelled, the same invoices counted for both. Then the box
 * has none, and `leftOut` says why; null when its shipments are on none. `ofSailings` null: that
 * could not be read, and a box that would need it is not judged: that read failing costs those boxes only.
 */
export function masterJobOfSailing(
  sailing: { masterJobId: string | null },
  counted: readonly { masterJobId: string | null }[],
  ofSailings: ReadonlySet<string> | null,
): { id: string | null; leftOut: MasterJobLeftOut | null } {
  if (sailing.masterJobId) return { id: sailing.masterJobId, leftOut: null };
  const ids = [...new Set(counted.flatMap((s) => (s.masterJobId ? [s.masterJobId] : [])))];
  if (ids.length === 0) return { id: null, leftOut: null };
  if (ofSailings === null) return { id: null, leftOut: "not_read" };
  if (ids.some((id) => ofSailings.has(id))) return { id: null, leftOut: "other_sailing" };
  if (ids.length > 1 || counted.some((s) => !s.masterJobId)) return { id: null, leftOut: "not_all" };
  return { id: ids[0]!, leftOut: null };
}

const amounts = (lines: readonly BoxBookingLine[]): MoneyIn[] => byCurrency(lines.map((l) => ({ currency: l.currency, amount: l.amount })));

/** An invoiced cost more than this share below its estimate is short of it (Review money M1). */
const SHORT_SHARE = 0.25;
/** On a box of several containers, an invoiced cost short of its estimate by this share of its smallest container's estimate of it, or more, is short of it (Review money M1). */
const SHORT_OF_A_CONTAINER = 0.75;

const cents = (v: number) => Math.round(v * 100);

/**
 * What an invoiced cost is short of its estimate by, when that is too much to be a price (Review money
 * M1); empty when it is not. Short: its invoices come to more than a quarter less than its estimate,
 * or - on a box of several containers - to less by three quarters of its smallest container's
 * estimate of it or more. A Master Job's lines name no container, and a cost may be invoiced by
 * several suppliers (the haulier's port-to-hub invoice and the CFS agent's are both Destination
 * Costs), so one container's invoice, or one supplier's, may be all that is in: the rest is to
 * accrue until the last one is. In the estimate's currency where the estimate and the invoices are all
 * in that one, else in CZK at the estimate's rates; null when they cannot be valued (a currency with
 * no rate, or no rates read): then whether it is short is not known (Review 2 money minor 2).
 * `perContainer` are the containers' estimates of the cost, one each.
 */
function shortfallOf(perContainer: readonly MoneyIn[], estimate: readonly MoneyIn[], booked: readonly MoneyIn[], rates: BoxRates | null): MoneyIn[] | null {
  if (estimate.length === 0 || booked.length === 0) return [];
  const one = estimate.length === 1 && booked.every((b) => b.currency === estimate[0]!.currency) ? estimate[0]!.currency : null;
  // In cents of the one currency they share, or of CZK at the estimate's rates: whole numbers, so the shares below are exact.
  const inCents = (list: readonly MoneyIn[]): number | null => {
    if (one) return cents(list.reduce((sum, m) => sum + m.amount, 0));
    const value = fullValue(list, rates);
    return value ? cents(value.czk) : null;
  };
  const est = inCents(estimate);
  const got = inCents(booked);
  if (est === null || got === null) return null;
  if (got >= est) return [];
  const short = est - got;
  const containers = perContainer.map((c) => inCents([c])).filter((v): v is number => v !== null && v > 0);
  const far = got < est * (1 - SHORT_SHARE) || (containers.length >= 2 && short >= Math.min(...containers) * SHORT_OF_A_CONTAINER);
  return far ? [{ currency: one ?? "CZK", amount: short / 100 }] : [];
}

/**
 * What of the box is invoiced. `box` are its box costs (lib/coLoadingBoxCosts boxCostsOf); `masterJob`
 * the lines of its Master Job (id null and no lines for none) and why one its shipments are on is not
 * read (masterJobOfSailing), null when they could not be read - nor are they for a box whose Master
 * Job could not be told (`leftOut` "not_read"); `own` its counted shipments' own lines of the box's
 * kinds, null when their money could not be read; `rates` the rates that value the estimate (the
 * departure day's), null when none were read; `ticks` the sailing's live "All invoices are in" ticks.
 */
export function boxBooked(
  box: SailingBoxCosts,
  masterJob: { id: string | null; lines: readonly BoxBookingLine[]; leftOut?: MasterJobLeftOut | null } | null,
  own: readonly BoxBookingLine[] | null,
  rates: BoxRates | null,
  ticks: readonly InvoicesInTick[] = [],
): BoxBooked {
  const zero: EarningsAmount = { czk: 0, eur: rateOf("EUR", rates) ? 0 : null };
  if (masterJob === null || masterJob.leftOut === "not_read" || own === null)
    return {
      read: false,
      masterJobId: masterJob?.id ?? null,
      masterJobLeftOut: masterJob?.leftOut ?? null,
      costs: [],
      extras: { booked: [], estimated: [] },
      totals: { estimate: zero, booked: zero, onExpected: zero, toAccrue: zero, alsoOwn: zero, variance: null },
      missingCurrencies: [],
    };
  const missing = new Set<string>();
  const note = (list: readonly MoneyIn[]) => {
    const { value, missing: left } = valueOf(list, rates);
    for (const c of left) missing.add(c);
    return value;
  };

  const costs = BOX_COST_KINDS.map((kind: BoxCostKind): BoxCostBooking => {
    const set = box.containers.flatMap((c) => c.lines.filter((l) => l.kind === kind && l.amount !== null).map((l) => ({ currency: l.currency, amount: l.amount! })));
    const estimate = byCurrency(set);
    const notSet = box.containers.filter((c) => !c.lines.some((l) => l.kind === kind && l.amount !== null)).map((c) => c.containerNo);
    const onMasterJob = masterJob.lines.filter((l) => l.kind === kind);
    const mine = own.filter((l) => l.kind === kind);
    const source: BoxCostBooking["source"] = onMasterJob.length > 0 ? "master_job" : mine.length > 0 ? "own" : "none";
    const lines = source === "master_job" ? onMasterJob : mine;
    const invoiced = lines.filter((l) => l.booked);
    const estimatedOnMasterJob = amounts(onMasterJob.filter((l) => !l.booked));
    // Accounts Payable's Expected list holds both, the Master Job's lines and the shipments' own.
    const onExpected = byCurrency([...estimatedOnMasterJob, ...amounts(mine.filter((l) => !l.booked))]);
    // A counted house's invoices of a cost the Master Job holds lines of. Where the Master Job still holds an estimate
    // of it, the invoice of that estimate may have been booked on the house (Review 2 money minor 1): it is set against
    // what is still an estimate there, so it is not accrued a second time; `left` is what then remains of that estimate.
    const housesInvoiced = source === "master_job" ? mine.filter((l) => l.booked) : [];
    const estimateLeft = housesInvoiced.length > 0 && estimatedOnMasterJob.length > 0 ? netOf(estimatedOnMasterJob, amounts(housesInvoiced), rates) : null;
    for (const c of estimateLeft?.notValued ?? []) missing.add(c);
    let state: BoxCostBooking["state"];
    let gross: MoneyIn[];
    let shortBy: MoneyIn[] = [];
    // A counted house's invoiced own lines of it that count toward what is invoiced of it (Review 2 money minor 1).
    let onHouses: BoxBookingLine[] = [];
    let unvalued = false;
    if (invoiced.length === 0 && housesInvoiced.length === 0) {
      // Nothing of it invoiced: its estimate is to accrue - the Master Job's own where the sailing has none, which
      // Accounts Payable's Expected list then accrues whole (below).
      gross = estimate.length > 0 ? estimate : estimatedOnMasterJob;
      state = gross.length > 0 || onExpected.length > 0 ? "not_invoiced" : "not_set";
    } else if (source === "master_job" && estimatedOnMasterJob.length > 0 && (!estimateLeft || estimateLeft.left.length > 0)) {
      // Part of it invoiced - on the Master Job, or only on a house while the Master Job holds an estimate of it: what is
      // still an estimate there is to accrue, at that estimate, less what the houses' invoices of it come to.
      state = "part";
      onHouses = housesInvoiced;
      gross = estimateLeft ? estimateLeft.left : estimatedOnMasterJob;
    } else {
      // Its invoices are in. An invoice a little lower than the estimate leaves nothing to accrue: none will come.
      // Review money M1: one far lower may be one container's or one supplier's only - the cost is partly invoiced
      // then, and what it is short by is to accrue (less what Accounts Payable's Expected list accrues, below).
      const alone = shortfallOf(set, estimate, amounts(invoiced), rates);
      // Review 2 money minor 1: the invoice missing from the Master Job may be booked on a counted house's own Costs: its
      // invoiced own lines of the cost then count toward what is invoiced of it, so it is not accrued a second time. So
      // they do where they cover what was still an estimate on the Master Job, and while the Master Job's invoices alone
      // fall short: beside a Master Job invoiced in full they stay "maybe entered twice" (Test Council S2-03).
      onHouses = estimateLeft || (alone !== null && alone.length > 0) ? housesInvoiced : [];
      const judged = onHouses.length > 0 ? shortfallOf(set, estimate, amounts([...invoiced, ...onHouses]), rates) : alone;
      // Review 2 money minor 2: invoices that cannot be set against the estimate - a currency with no rate, or no rates
      // read - may still be short: nothing is accrued of it, and the box stays on the list to be checked, never dropped.
      unvalued = judged === null;
      shortBy = judged ?? [];
      state = shortBy.length > 0 ? "part" : "invoiced";
      gross = shortBy;
    }
    // What its invoices come to: the Master Job's (or the houses' own where it has none), and a house's that counts.
    let booked = amounts([...invoiced, ...onHouses]);
    // Review 2 money M2 (the owner's answer "Yes, add the tick"): a manager confirmed that every invoice of it is in.
    // While its invoices come to exactly what they came to then, it counts as invoiced in full: nothing of it is
    // accrued here - no shortfall - and its difference from the estimate shows as a difference only. An estimate still
    // typed on its Master Job or a shipment stays on Accounts Payable's Expected list (`onExpected`), and is said so.
    // An invoice added, taken off or changed since lapses it for good: it is judged as above, and said so.
    const tick = ticks.find((t) => t.kind === kind) ?? null;
    // With no rate to value them it is not known whether the houses' invoices count (`onHouses`): as they did when it was ticked.
    if (tick && unvalued && housesInvoiced.length > 0 && !sameAmounts(tick.invoiced, booked)) {
      const withHouses = amounts([...invoiced, ...housesInvoiced]);
      if (sameAmounts(tick.invoiced, withHouses)) {
        onHouses = housesInvoiced;
        booked = withHouses;
      }
    }
    const holds = !!tick && !tick.lapsed && booked.length > 0 && sameAmounts(tick.invoiced, booked);
    // A Master Job that is not read for this box (`leftOut`) - a shipment linked to the sailing and not put on it yet -
    // says nothing of its invoices: the tick neither counts nor lapses, and counts again once it is read.
    const lapsed = !!tick && (tick.lapsed || (!holds && !masterJob.leftOut));
    if (holds) {
      state = "invoiced";
      gross = [];
      shortBy = [];
      unvalued = false;
    }
    const net = netOf(gross, onExpected, rates);
    for (const c of net.notValued) missing.add(c);
    const estimateValue = estimate.length > 0 ? fullValue(estimate, rates) : null;
    const bookedValue = booked.length > 0 ? fullValue(booked, rates) : null;
    for (const list of [estimate, booked]) note(list);
    return {
      kind,
      source,
      state,
      estimate,
      notSet,
      booked,
      estimatedOnMasterJob,
      onExpected,
      toAccrue: net.left,
      accruedAtMasterJob: invoiced.length === 0 && estimate.length === 0 && estimatedOnMasterJob.length > 0,
      estimateValue,
      bookedValue,
      comesTo: fullValue([...booked, ...gross], rates),
      // A cost invoiced while a container has no estimate of it is no difference to read: the invoice may cover that container too.
      variance: state === "invoiced" && !unvalued && notSet.length === 0 && estimateValue && bookedValue ? minus(bookedValue, estimateValue) : null,
      shortBy,
      ownInvoiced: amounts(onHouses),
      unvalued,
      // The houses' lines that count toward its invoices are named there, not again as maybe entered twice.
      alsoOwn: source === "master_job" ? amounts(mine.filter((l) => !onHouses.includes(l))) : [],
      ...(tick ? { invoicesIn: { byName: tick.byName, at: tick.at, invoiced: byCurrency(tick.invoiced), lapsed } } : {}),
    };
  });

  const all = (pick: (c: BoxCostBooking) => MoneyIn[]) => byCurrency(costs.flatMap(pick));
  const variances = costs.flatMap((c) => (c.variance ? [c.variance] : []));
  return {
    read: true,
    masterJobId: masterJob.id,
    masterJobLeftOut: masterJob.leftOut ?? null,
    costs,
    extras: { booked: amounts(masterJob.lines.filter((l) => l.kind === "extra" && l.booked)), estimated: amounts(masterJob.lines.filter((l) => l.kind === "extra" && !l.booked)) },
    totals: {
      estimate: note(all((c) => c.estimate)),
      booked: note(all((c) => c.booked)),
      onExpected: note(all((c) => c.onExpected)),
      toAccrue: note(all((c) => c.toAccrue)),
      alsoOwn: note(all((c) => c.alsoOwn)),
      variance:
        variances.length === 0
          ? null
          : { czk: round2(variances.reduce((s, v) => s + v.czk, 0)), eur: variances.some((v) => v.eur === null) ? null : round2(variances.reduce((s, v) => s + v.eur!, 0)) },
    },
    missingCurrencies: [...missing].sort(),
  };
}

/** The shipments' own lines of the box's kinds, of these shipments of the box (a Short-shipped one is not in it: the service leaves it out); null when the money of one of them could not be read. */
export function ownLinesOf(counted: readonly { id: string }[], money: ReadonlyMap<string, { ownBoxLines?: BoxBookingLine[] }> | null): BoxBookingLine[] | null {
  if (!money) return null;
  const out: BoxBookingLine[] = [];
  for (const s of counted) {
    const m = money.get(s.id);
    if (!m) return null;
    out.push(...(m.ownBoxLines ?? []));
  }
  return out;
}
