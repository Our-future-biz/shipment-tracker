import { CONTAINER_TYPES, containerType } from "@/lib/cargo";
import { isOogType } from "@/lib/oogGauge";
import { gaugeJudgementOf, isOog, worstJudgement, type CargoMeasures, type GaugeJudgement } from "./loadStats";
import type { LoadPlan } from "./plan";

// "Put the plan on the quote" (Council Outlay 14, P7, D20): a plan's equipment as a Sea FCL quote's
// container lines, and its cargo's measures as the quote's out-of-gauge block - offered, shown old
// against new, and written only when the user confirms. A plan never changes its quote by itself.

/** A quote's container line and its out-of-gauge block, as the quote keeps them. */
export interface QuoteBox {
  qty: number;
  type: string;
  /** Cargo weight per container, in kg. */
  weight?: number;
  /** Names the line for the charges priced for its containers only. */
  id?: string;
}

/** A buying line of the quote, as far as its price per container goes. */
export interface QuoteCharge {
  type?: string;
  basis?: string;
  containerType?: string;
  /** The container lines (their ids) the price is for; absent when it is for all of the type. */
  containerLines?: readonly string[];
  unitPrice?: number | string | null;
}
export interface QuoteGauge {
  inGauge?: boolean;
  length?: number;
  width?: number;
  height?: number;
}

export interface PlanForQuote {
  /** One line per container type of the plan, in the plan's order; the cargo weight per container is the type's average. */
  containers: QuoteBox[];
  /** The out-of-gauge block of the plan's open tops or flat racks (see `gaugeBlock`); null when it has none, or more than one type of them. */
  oog: Required<QuoteGauge> | null;
  /**
   * The open-top and flat-rack types of the plan, in its order. A quote has one out-of-gauge block,
   * judged against each such type it carries: it can describe the cargo of one type, so a plan with
   * two or more writes none.
   */
  gaugeTypes: string[];
  /** Types of the plan a quote's container list does not hold (a 20' high cube, a hard-top). */
  unknown: string[];
  /** Colli the plan found no place for. */
  notLoaded: number;
}

export function planForQuote(plan: LoadPlan): PlanForQuote {
  const byType = new Map<string, { qty: number; weightKg: number }>();
  for (const load of plan.loads) {
    const entry = byType.get(load.container.name) ?? { qty: 0, weightKg: 0 };
    byType.set(load.container.name, { qty: entry.qty + 1, weightKg: entry.weightKg + load.totalWeightKg });
  }
  const special = plan.loads.filter((load) => isOogType(load.container.name));
  const gaugeTypes = [...new Set(special.map((load) => load.container.name))];
  const judgements = special.flatMap((load) => gaugeJudgementOf(load) ?? []);
  return {
    containers: [...byType].map(([type, { qty, weightKg }]) => ({ qty, type, weight: averageKg(weightKg, qty) })),
    oog: gaugeTypes.length === 1 ? gaugeBlock(judgements, special[0]!.container.group === "flat-rack") : null,
    gaugeTypes,
    unknown: [...byType.keys()].filter((type) => !CONTAINER_TYPES.includes(type)),
    notLoaded: plan.notLoaded.reduce((sum, entry) => sum + entry.colli, 0),
  };
}

/** The average to three decimals, as a quote shows figures: rounded to whole kilograms, it would add up to another total than the plan's. */
const averageKg = (weightKg: number, qty: number) => Math.round((weightKg / qty) * 1000) / 1000;

/**
 * The out-of-gauge block of the containers of one type, from the table's verdict on each, so that
 * the quote's check of the block gives the verdict the plan gives. On flat racks the largest
 * measures over them: a measure is out of gauge only past its limit, so the largest is out where any
 * container's is. On open tops the measures of the piece that stands for the worst of them: an open
 * top is loaded piece by piece, and measures of different pieces taken together would be cargo that
 * goes on none. In gauge unless the table calls a container out of gauge; the liner's confirmation
 * is not out of gauge.
 */
function gaugeBlock(judgements: readonly GaugeJudgement[], flatRack: boolean): Required<QuoteGauge> | null {
  const worst = worstJudgement(judgements);
  if (!worst) return null;
  const most = (pick: (m: CargoMeasures) => number) => Math.max(...judgements.map((j) => pick(j.measures)));
  const measures = flatRack ? { length: most((m) => m.length), width: most((m) => m.width), height: most((m) => m.height) } : worst.measures;
  return { inGauge: !judgements.some((j) => isOog(j.check)), ...measures };
}

/** A quote's container lines in a few words: "2 × 40' HC (12,000 kg each) + 1 × 40' FR"; "None" for no line. */
export const boxesWords = (lines: readonly QuoteBox[] | undefined): string =>
  (lines ?? []).map((l) => `${l.qty} × ${containerType(l.type)}${l.weight ? ` (${l.weight.toLocaleString("en-US")} kg each)` : ""}`).join(" + ") || "None";

/** A quote's out-of-gauge block in a few words: "Out of gauge · 1,262 × 300 × 250 cm (L × W × H)"; "Not answered" for an empty one. */
export function gaugeWords(oog: QuoteGauge | null | undefined): string {
  if (!oog || (typeof oog.inGauge !== "boolean" && !oog.length && !oog.width && !oog.height)) return "Not answered";
  const n = (v: number | undefined) => (v ? v.toLocaleString("en-US") : "?");
  return `${oog.inGauge === true ? "In gauge" : oog.inGauge === false ? "Out of gauge" : "In gauge not answered"} · ${n(oog.length)} × ${n(oog.width)} × ${n(oog.height)} cm (L × W × H)`;
}

/** Why a plan cannot be put on a quote, in a sentence; null when it can. `editBlocked`: why this user may not change the quote. */
export function putOnQuoteRefusal(found: PlanForQuote, quote: { containerQuote: boolean; closed: boolean; editBlocked?: string | null }): string | null {
  if (!quote.containerQuote) return "Only a Sea FCL quote carries container lines: this quote's cargo is its package lines.";
  if (quote.closed) return "This quote is closed: its cargo can no longer be changed.";
  if (quote.editBlocked) return quote.editBlocked;
  if (found.containers.length === 0) return "The plan loads no container: there is nothing to put on the quote.";
  if (found.unknown.length > 0) return `A quote's container list has no ${found.unknown.join(" or ")}: nominate other equipment in the plan, or type the containers on the quote yourself.`;
  return null;
}

/**
 * Whether "Put on the quote" may write the plan's lines: the plan is worked out, nothing refuses it,
 * and neither the plan nor the planner's settings are being read - until they are, the lines would
 * come from an older copy of the plan or from the starting figures.
 */
export const canPutOnQuote = (found: PlanForQuote | null, refusal: string | null, reading: boolean): boolean => found !== null && refusal === null && !reading;

/** The container types a quote has now and would no longer have with the plan's lines, in the quote's order. */
export const droppedTypes = (now: readonly QuoteBox[], next: readonly QuoteBox[]): string[] => [...new Set(now.map((l) => containerType(l.type)).filter((type) => type && !hasType(next, type)))];

const hasType = (lines: readonly QuoteBox[], type: string) => lines.some((l) => containerType(l.type) === type);

/**
 * The plan's lines as they go onto the quote: a type the quote has one line of stays that line, so
 * the prices picked for its containers stay with it. Of two lines of a type nobody can say which one
 * the plan's is: its line is a new one, and `unpricedCharges` tells which prices that leaves behind.
 */
export function linesForQuote(now: readonly QuoteBox[], next: readonly QuoteBox[]): QuoteBox[] {
  return next.map((line) => {
    const same = now.filter((l) => containerType(l.type) === containerType(line.type));
    return same.length === 1 && same[0]!.id ? { ...line, id: same[0]!.id } : line;
  });
}

/**
 * The charges that count now but would count 0 with the lines `next`, though their container type stays:
 * their price was picked for container lines the quote would no longer have. As "Ocean Freight (40' HC)".
 */
export function unpricedCharges(charges: readonly QuoteCharge[], now: readonly QuoteBox[], next: readonly QuoteBox[]): string[] {
  const covers = (charge: QuoteCharge, lines: readonly QuoteBox[]) => lines.some((l) => !!l.id && charge.containerLines!.includes(l.id));
  const lost = charges.filter((c) => c.basis === "container" && c.containerLines && Number(c.unitPrice) && hasType(next, containerType(c.containerType)) && covers(c, now) && !covers(c, next));
  return [...new Set(lost.map((c) => `${c.type || "A charge"} (${containerType(c.containerType)})`))];
}
