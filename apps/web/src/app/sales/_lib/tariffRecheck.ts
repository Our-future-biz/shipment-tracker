import { containerType } from "@/lib/cargo";
import { formatDate } from "@/lib/date";
import { isCollectionLine } from "./collectionQuote";
import { isOceanLine } from "./oceanQuote";
import { isRailLine } from "./railQuote";
import { tradeDirectionOf } from "./tariffQuote";
import { computeCargo, isContainerQuote } from "./salesQuote";
import { asksValidity } from "./statusChange";
import type { CostLine, SalesQuoteData } from "./types";

// A buying line priced from a tariff that prices by weight - rail (each container's cargo weight)
// and collections (the shipment's gross weight) - remembers the cargo weight it was priced for
// (pricedFor). When the weight in Cargo details changes afterwards, Pricing marks the line and asks
// for the rate to be checked again, until the tariff is picked again, the rate is changed by hand,
// or the user says it still holds. Ocean tariffs price by container type, not weight: their lines
// are not marked.

/** The cargo weight a tariff priced by: each container type's cargo weight per box on a full-container quote, else the gross weight. */
export function cargoWeightKey(data: SalesQuoteData): string {
  if (isContainerQuote(data)) {
    const boxes = new Set((data.containers ?? []).filter((c) => (Number(c.qty) || 0) > 0).map((c) => `${containerType(c.type)} ${Number(c.weight) || 0} kg`));
    return [...boxes].sort().join(", ");
  }
  return `${computeCargo(data).grossWeight} kg`;
}

/** Whether a line's tariff prices by weight. */
export const pricedByWeight = (line: CostLine): boolean => isRailLine(line) || isCollectionLine(line);

/** The buying lines with those at `indexes` marked as priced for the cargo weight the quote has now. */
export function stampPricedFor(lines: CostLine[], indexes: Iterable<number>, data: SalesQuoteData): CostLine[] {
  const at = new Set(indexes);
  const key = cargoWeightKey(data);
  return lines.map((l, i) => (at.has(i) && pricedByWeight(l) ? { ...l, pricedFor: key } : l));
}

/** Whether a line was priced from a tariff that is for one direction or both: rail and ocean (collections have none, see legsForOtherDirection). */
export const pricedByDirection = (line: CostLine): boolean => isRailLine(line) || isOceanLine(line);

/** The buying lines with those at `indexes` marked as priced in the quote's Trade Direction. */
export function stampDirection(lines: CostLine[], indexes: Iterable<number>, data: SalesQuoteData): CostLine[] {
  const at = new Set(indexes);
  const direction = tradeDirectionOf(data);
  return lines.map((l, i) => {
    if (!at.has(i)) return l;
    if (isCollectionLine(l)) return { ...l, pricedDirection: legDirectionOf(data) };
    return direction && pricedByDirection(l) ? { ...l, pricedDirection: direction } : l;
  });
}

// A collections tariff serves both directions, but its line is one leg: from the pickup on an export, to
// the consignee on an import - and without a Trade Direction, as the drawer takes it (collectionRouteOf).
const legDirectionOf = (data: SalesQuoteData): "import" | "export" => tradeDirectionOf(data) ?? "import";

/**
 * The indexes of the collections lines priced in another Trade Direction than the quote has now: a
 * delivery to the consignee left on what is now an export (SA30-1949). Marked and warned of, not taken
 * off and no bar to sending: a quote may well have both legs.
 */
export function legsForOtherDirection(data: SalesQuoteData): number[] {
  const direction = legDirectionOf(data);
  return (data.buyingLines ?? []).flatMap((l, i) => (isCollectionLine(l) && l.pricedDirection !== undefined && l.pricedDirection !== direction ? [i] : []));
}

/**
 * The indexes of the buying lines priced from a tariff in another Trade Direction than the quote has
 * now: an import tariff does not price an export, nor the other way round. Their tariff is picked again
 * (or the lines go) before the quote is sent. Lines priced before the direction was remembered are not known.
 */
export function linesForOtherDirection(data: SalesQuoteData): number[] {
  const direction = tradeDirectionOf(data);
  return (data.buyingLines ?? []).flatMap((l, i) =>
    pricedByDirection(l) && l.pricedDirection !== undefined && l.pricedDirection !== direction ? [i] : [],
  );
}

/** Why the quote can't be sent for its lines priced in another Trade Direction; null when none is. */
export function otherDirectionBlock(data: SalesQuoteData): string | null {
  const lines = linesForOtherDirection(data);
  if (!lines.length) return null;
  const was = data.buyingLines?.[lines[0]!]?.pricedDirection;
  return `${lines.length === 1 ? "A buying line was" : `${lines.length} buying lines were`} priced from ${was === "import" ? "an import" : "an export"} tariff, and the quote is ${
    tradeDirectionOf(data) ? `now an ${tradeDirectionOf(data)}` : "without a Trade Direction"
  } — pick the tariff again under Tariffs available, or remove the line${lines.length === 1 ? "" : "s"}`;
}

/** The indexes of the buying lines priced for another cargo weight than the quote has now. */
export function linesToRecheck(data: SalesQuoteData): number[] {
  const key = cargoWeightKey(data);
  return (data.buyingLines ?? []).flatMap((l, i) => (pricedByWeight(l) && l.pricedFor !== undefined && l.pricedFor !== key ? [i] : []));
}

/**
 * The buying lines after an edit, with a line to recheck whose rate was changed by hand marked as
 * priced for today's weight: whoever changed it has checked it. Null when none was.
 */
export function rechecked(before: readonly CostLine[], after: CostLine[], data: SalesQuoteData): CostLine[] | null {
  const key = cargoWeightKey(data);
  let changed = false;
  const lines = after.map((l, i) => {
    if (!pricedByWeight(l) || l.pricedFor === undefined || l.pricedFor === key) return l;
    // The same line before: at the same place while no line came or went, else by its pair.
    const was = before.length === after.length ? before[i] : before.find((b) => !!b.pairId && b.pairId === l.pairId);
    if (!was || (Number(was.amount) === Number(l.amount) && was.unitPrice === l.unitPrice)) return l;
    changed = true;
    return { ...l, pricedFor: key };
  });
  return changed ? lines : null;
}

/**
 * `patch` (what opening the quote puts right) with the rates priced by weight before the weight was
 * remembered taken as priced for the weight the quote has now, so a later change of it marks them - and
 * the collections lines from before their direction was remembered as priced in the direction their
 * description names (collectionDescription), else in the quote's.
 */
export function withPricedForNow(data: SalesQuoteData, patch: Partial<SalesQuoteData>): Partial<SalesQuoteData> {
  const lines = patch.buyingLines ?? data.buyingLines ?? [];
  const unknown = lines.flatMap((l, i) => (pricedByWeight(l) && l.pricedFor === undefined ? [i] : []));
  const legs = lines.flatMap((l, i) => (isCollectionLine(l) && l.pricedDirection === undefined ? [i] : []));
  if (!unknown.length && !legs.length) return patch;
  const now = { ...data, ...patch };
  const stamped = stampDirection(stampPricedFor(lines, unknown, now), legs, now);
  return { ...patch, buyingLines: stamped.map((l, i) => (legs.includes(i) ? { ...l, pricedDirection: describedLeg(l) ?? l.pricedDirection } : l)) };
}

// The leg a collections line says it is: "Delivery Dobrovíz → Brno" is an import's.
function describedLeg(line: CostLine): "import" | "export" | null {
  if (/^Delivery /.test(line.description ?? "")) return "import";
  return /^Collection /.test(line.description ?? "") ? "export" : null;
}

// A buying line priced from a tariff (ocean, rail, collections) keeps the tariff's last valid day
// (tariffValidTo). A quote valid longer than the earliest of them promises a price past its buying
// rate: Pricing, Shipping terms and the moves to Ready to Send and Quoted say so. A warning to read,
// not a block (owner's answer Q12, User Council 20 Nov 2026). Lines priced before the day was kept
// are not known.

const tariffKindOf = (line: CostLine): string | null => (isOceanLine(line) ? "ocean" : isRailLine(line) ? "rail" : isCollectionLine(line) ? "collections" : null);

/** The tariff the quote's buying holds the shortest by: its last valid day, supplier and kind; null when no line keeps a day. */
export function earliestTariffValidity(data: Pick<SalesQuoteData, "buyingLines">): { validTo: string; supplier: string; kind: string } | null {
  let earliest: { validTo: string; supplier: string; kind: string } | null = null;
  for (const line of data.buyingLines ?? []) {
    const kind = tariffKindOf(line);
    if (!kind || !line.tariffValidTo) continue;
    if (!earliest || line.tariffValidTo < earliest.validTo) earliest = { validTo: line.tariffValidTo, supplier: line.supplier?.trim() ?? "", kind };
  }
  return earliest;
}

/**
 * Why the quote's Valid until (`validUntil`, YYYY-MM-DD) is later than a tariff its buying lines
 * were priced from holds, in words; null when it is not, or either day is unknown.
 */
export function tariffValidityWarning(data: Pick<SalesQuoteData, "buyingLines">, validUntil: string | null | undefined): string | null {
  const until = validUntil?.slice(0, 10);
  const earliest = earliestTariffValidity(data);
  if (!until || !earliest || until <= earliest.validTo) return null;
  const tariff = `the ${earliest.supplier ? `${earliest.supplier} ` : ""}${earliest.kind} tariff`;
  return `The quote is valid until ${formatDate(until)}, but ${tariff} its buying was priced from is valid only until ${formatDate(earliest.validTo)}`;
}

/** What to do about it, after the warning: the same words wherever it is shown. */
export const TARIFF_VALIDITY_ADVICE = "Set an earlier Valid until under Shipping terms, or pick a tariff valid longer under Tariffs available. The quote can still be sent.";

/**
 * The same for a quote e-mailed with no Valid until at all (marking it as sent asks for one, the
 * e-mail may go before that): its price holds with no end, past a tariff its buying was priced from. Null when no line keeps a tariff's day.
 */
export function noValidityWarning(data: Pick<SalesQuoteData, "buyingLines">): string | null {
  const earliest = earliestTariffValidity(data);
  if (!earliest) return null;
  const tariff = `the ${earliest.supplier ? `${earliest.supplier} ` : ""}${earliest.kind} tariff`;
  return `The quote has no Valid until, but ${tariff} its buying was priced from is valid only until ${formatDate(earliest.validTo)}`;
}

/** What to do about a quote sent with no Valid until, after its warning. */
export const NO_VALIDITY_ADVICE = "Set a Valid until under Shipping terms, or pick a tariff valid longer under Tariffs available. The e-mail can still go; marking the quote as sent asks for the date.";

/**
 * The quotes of a bulk move to Ready to Send or Quoted on the Quotes list whose price holds longer
 * than a tariff their buying was priced from, by quote number. The list's bulk status change is a
 * way to send a quote too, so it is warned of as the quote page's status menu is (mock council M4).
 * A bulk move keeps each quote's Valid until while it holds (server validityOnSending); one without
 * goes to Quoted with the date `chosen` in the confirmation. A decided quote is left out - the
 * server refuses the move anyway.
 */
export function bulkValidityWarnings(
  status: string,
  quotes: readonly { quoteNumber: string; status: string; validUntil: string | null; data: Pick<SalesQuoteData, "buyingLines"> }[],
  chosen: { validUntil: string; today: string },
): string[] {
  if (status !== "ready_to_send" && status !== "quoted") return [];
  return quotes
    .filter((q) => !["won", "lost", "replaced"].includes(q.status))
    .filter((q) => tariffValidityWarning(q.data, status === "quoted" && asksValidity(q.validUntil, chosen.today) ? chosen.validUntil : q.validUntil))
    .map((q) => q.quoteNumber);
}

/** What the bulk confirmation says of the quotes bulkValidityWarnings named; null when there are none. */
export function bulkValidityText(quoteNumbers: readonly string[]): string | null {
  if (!quoteNumbers.length) return null;
  return `Valid longer than a tariff their buying was priced from: ${quoteNumbers.join(", ")}. Open the quote to set an earlier Valid until or pick a tariff valid longer. They can still be sent.`;
}

/** Whether a tariff offer (its last valid day `validTo`) ends before the quote's Valid until: the "Tariffs available" drawers mark it. */
export function endsBeforeQuote(validTo: string | null | undefined, quoteValidUntil: string | null | undefined): boolean {
  const until = quoteValidUntil?.slice(0, 10);
  return !!validTo && !!until && validTo < until;
}
