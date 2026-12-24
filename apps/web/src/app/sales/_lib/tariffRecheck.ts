import { containerType } from "@/lib/cargo";
import { formatDate } from "@/lib/date";
import { collectionFreightOf, collectionRouteOf, inputsOfCollectionRoute, isCollectionLine, type CollectionLeg } from "./collectionQuote";
import { inputsOfOceanRoute, isOceanLine, oceanRouteOf } from "./oceanQuote";
import { inputsOfRailRoute, isRailLine, railRouteOf } from "./railQuote";
import { tradeDirectionOf, type TariffPick } from "./tariffQuote";
import { computeCargo, isContainerQuote, lineRate } from "./salesQuote";
import { asksValidity } from "./statusChange";
import type { CostLine, PricedInputs, QuoteContainerLine, SalesQuoteData } from "./types";

// What a tariff was asked for when a buying line was priced from it (CostLine.pricedInputs, stamped by
// the route a pick asked) against what the quote asks for now: another port, place, weight, volume,
// dangerous goods or containers, and the line is marked, and the quote is not sent, until the tariff is
// picked again, the rate changed by hand, or "Rates still hold" pressed (pricedHeld). Twin of the
// server's quotes/lib/tariffRoute.ts linesPricedForOther: pricedHeld is compared as text, so both
// build the same inputs.

type TariffKind = "ocean" | "rail" | "collection";

/** The tariff a buying line is priced from; null for any other line. */
export const lineTariffKind = (line: CostLine): TariffKind | null => (isOceanLine(line) ? "ocean" : isRailLine(line) ? "rail" : isCollectionLine(line) ? "collection" : null);

// The quote's own route asked for a line's tariff. Our hub and the day are no detail of the quote, and are not among the inputs.
function routeInputs(kind: TariffKind, data: SalesQuoteData, leg?: CollectionLeg): PricedInputs {
  if (kind === "collection") return inputsOfCollectionRoute(collectionRouteOf(data, [], "", leg));
  return kind === "rail" ? inputsOfRailRoute(railRouteOf(data, "")) : inputsOfOceanRoute(oceanRouteOf(data, ""));
}

/** What the quote asks the tariffs of a kind for now, by the route its drawer opens with; null when the quote's mode has no such tariff. */
export function tariffInputsOf(kind: TariffKind, data: SalesQuoteData): PricedInputs | null {
  const priced = kind === "collection" ? collectionFreightOf(data.serviceType) !== null : isContainerQuote(data);
  return priced ? routeInputs(kind, data) : null;
}

/** The inputs as one text to compare and to keep (CostLine.pricedHeld): the keys sorted, as JSON. */
export const inputsKey = (inputs: PricedInputs): string => JSON.stringify(Object.fromEntries(Object.entries(inputs).sort(([a], [b]) => (a < b ? -1 : 1))));

/** The leg a collections line is, as its description says it; a quote can have both. Undefined: the quote's. */
export function legOfLine(line: CostLine): CollectionLeg | undefined {
  const description = line.description?.trim();
  if (description?.startsWith("Delivery ")) return "delivery";
  return description?.startsWith("Collection ") ? "collection" : undefined;
}

const chargeOf = (line: CostLine) => line.chargeCode || line.type;
const chargesBox = (line: CostLine, box: QuoteContainerLine) =>
  line.containerLines ? !!box.id && line.containerLines.includes(box.id) : !line.containerType || containerType(line.containerType) === containerType(box.type);

/**
 * The containers the lines of a pick (`pick`, among the quote's buying lines) are for: those its freight
 * names, when some of it names its own; else all but those only another line of the same charge prices.
 */
export function boxesOfPick(pick: readonly CostLine[], data: SalesQuoteData): QuoteContainerLine[] {
  const buying = data.buyingLines ?? [];
  const freight = pick.filter((l) => l.basis === "container");
  const boxes = data.containers ?? [];
  if (!freight.length) return boxes;
  const own = (box: QuoteContainerLine) => freight.some((l) => chargesBox(l, box));
  if (freight.some((l) => l.containerLines)) return boxes.filter(own);
  const others = buying.filter((l) => !pick.includes(l) && l.basis === "container" && freight.some((f) => chargeOf(f) === chargeOf(l)));
  return boxes.filter((box) => own(box) || !others.some((l) => chargesBox(l, box)));
}

/** What the quote asks a line's tariff for now: for the containers of its pick, or the leg it is; null for a line of no tariff. */
export function lineInputsNow(line: CostLine, data: SalesQuoteData): PricedInputs | null {
  const kind = lineTariffKind(line);
  if (!kind) return null;
  if (kind === "collection") return routeInputs(kind, data, legOfLine(line));
  const pick = (data.buyingLines ?? []).filter((l) => l.tariffRef === line.tariffRef && (l.pickId ?? "") === (line.pickId ?? ""));
  return routeInputs(kind, { ...data, containers: boxesOfPick(pick, data) });
}

/** The indexes of the buying lines priced from a tariff for other details than the quote has now, which nobody said still hold. */
export function linesPricedForOther(data: SalesQuoteData): number[] {
  return (data.buyingLines ?? []).flatMap((l, i) => {
    const now = l.pricedInputs && lineInputsNow(l, data);
    if (!now) return [];
    const key = inputsKey(now);
    return key !== inputsKey(l.pricedInputs!) && key !== l.pricedHeld ? [i] : [];
  });
}

/** Why the quote can't be sent for its lines priced for other details, in the server's words (tariffRecheckGateMessage); null when none is. */
export const tariffRecheckBlock = (data: SalesQuoteData): string | null =>
  linesPricedForOther(data).length
    ? "A buying line's tariff price was picked for other details of the quote - pick the tariff again in Pricing, or confirm that the rates still hold, before the quote goes out"
    : null;

/** The buying lines with those at `indexes` kept as priced ("Rates still hold"), for what the quote asks now. */
export function withRatesHeld(lines: CostLine[], indexes: readonly number[], data: SalesQuoteData): CostLine[] {
  const now = { ...data, buyingLines: lines };
  return stampPricedFor(lines, indexes, data).map((l, i) => {
    const inputs = indexes.includes(i) && l.pricedInputs ? lineInputsNow(l, now) : null;
    return inputs ? { ...l, pricedHeld: inputsKey(inputs) } : l;
  });
}

const PLACE_INPUTS = ["port", "pol", "pod", "place", "postcode", "country"];
const POSTCODE = /^\d{5}$/;

// The names of the inputs that differ.
const differing = (was: PricedInputs, now: PricedInputs) => [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((name) => (was[name] ?? "") !== (now[name] ?? ""));

/**
 * A pick just made, held (pricedHeld) where all that differs from the quote is a place typed under Tariffs
 * available that the quote does not say itself: no postcode in its address, or only the name of the town.
 * Marked for it, the line could not be cleared by picking again. It is marked once the quote's own place changes.
 */
export function withTypedPlaceHeld(pick: TariffPick, quote: SalesQuoteData): TariffPick {
  const data = { ...quote, ...(pick.containers ? { containers: pick.containers } : {}), buyingLines: pick.lines };
  const lines = pick.lines.map((l, i) => {
    const now = i >= pick.at && i < pick.at + pick.count && l.pricedInputs ? lineInputsNow(l, data) : null;
    if (!now) return l;
    const was = l.pricedInputs!;
    const unsaid = (name: string) => PLACE_INPUTS.includes(name) && (!now[name] || (name === "place" && POSTCODE.test(was[name] ?? "") && !POSTCODE.test(now[name]!)));
    const other = differing(was, now);
    // The country goes with the place it is of.
    const placeUnsaid = other.some((name) => (name === "place" || name === "postcode") && unsaid(name));
    const typed = other.length > 0 && other.every((name) => unsaid(name) || (name === "country" && placeUnsaid));
    return typed ? { ...l, pricedHeld: inputsKey(now) } : l;
  });
  return { ...pick, lines };
}

/** Whether a line at `indexes` that a tariff wrote the route of names another place than the quote has now: "Rates still hold" keeps its text. */
export function namesOldPlace(data: SalesQuoteData, indexes: readonly number[]): boolean {
  return indexes.some((i) => {
    const line = data.buyingLines?.[i];
    const now = line?.pricedInputs && lineInputsNow(line, data);
    return !!now && !!line!.description?.includes("→") && differing(line!.pricedInputs!, now).some((name) => PLACE_INPUTS.includes(name));
  });
}

// The inputs as people call them, in the order they are told.
const INPUT_NAMES: Record<string, string> = {
  mode: "freight mode",
  port: "port",
  pol: "Port of Loading",
  pod: "Port of Discharge",
  place: "inland place",
  postcode: "postcode",
  country: "country",
  dangerous: "dangerous goods",
  boxes: "containers",
  weight: "weight",
  cbm: "volume",
  longest: "longest piece",
};
const INPUT_UNITS: Record<string, string> = { weight: " kg", cbm: " m³", longest: " cm" };

function inputText(name: string, value: string | undefined): string {
  if (!value) return "none";
  if (name === "dangerous") return value === "true" ? "yes" : "no";
  if (name === "mode") return value === "sea_lcl" ? "Sea LCL" : "Air";
  if (name === "boxes") return value.split(", ").map((b) => b.replace(/^(\d+)x/, "$1 × ").replace(/@0$/, "").replace(/@([\d.]+)$/, " with $1 kg")).join(", ");
  return `${value}${INPUT_UNITS[name] ?? ""}`;
}

/** What changed since the lines at `indexes` were priced, each said once: "Port of Discharge: priced for NZAKL, now NZTRG". */
export function recheckReasons(data: SalesQuoteData, indexes: readonly number[]): string[] {
  const reasons = indexes.flatMap((i) => {
    const line = data.buyingLines?.[i];
    const now = line?.pricedInputs && lineInputsNow(line, data);
    if (!now) return [];
    const was = line!.pricedInputs!;
    return Object.keys(INPUT_NAMES)
      .filter((name) => (was[name] ?? "") !== (now[name] ?? ""))
      .map((name) => `${INPUT_NAMES[name]!.replace(/^./, (c) => c.toUpperCase())}: priced for ${inputText(name, was[name])}, now ${inputText(name, now[name])}`);
  });
  return [...new Set(reasons)];
}

// A buying line priced from a tariff that prices by weight - rail (each container's cargo weight)
// and collections (the shipment's gross weight) - remembers the cargo weight it was priced for
// (pricedFor). When the weight in Cargo details changes afterwards, Pricing marks the line and asks
// for the rate to be checked again, until the tariff is picked again, the rate is changed by hand,
// or the user says it still holds. Ocean tariffs price by container type, not weight: their lines
// are not marked. This is the mark of lines priced before all they were asked for was kept
// (pricedInputs, above); a line that has those goes by them, and only they hold the sending.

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

/** The indexes of the buying lines priced for another cargo weight than the quote has now, of those from before their inputs were kept. */
export function linesToRecheck(data: SalesQuoteData): number[] {
  const key = cargoWeightKey(data);
  return (data.buyingLines ?? []).flatMap((l, i) => (!l.pricedInputs && pricedByWeight(l) && l.pricedFor !== undefined && l.pricedFor !== key ? [i] : []));
}

const rateOf = (line: CostLine) => `${lineRate(line)} ${line.currency}`;

/**
 * The buying lines after an edit in Pricing, with a tariff's line whose rate, currency, basis or charge
 * was changed by hand marked as such (priceByHand: "Override", and the overnight check keeps it). A rate
 * changed has been checked too: a line to recheck is priced for what the quote asks now.
 */
export function withHandPrices(before: readonly CostLine[], after: CostLine[], data: SalesQuoteData): CostLine[] {
  const checked: number[] = [];
  const lines = after.map((l, i) => {
    if (!lineTariffKind(l)) return l;
    // The same line before: at the same place while no line came or went, else by its pair.
    const was = before.length === after.length ? before[i] : before.find((b) => !!b.pairId && b.pairId === l.pairId);
    if (!was || was.tariffRef !== l.tariffRef) return l;
    const sameBasis = (was.basis ?? "lumpsum") === (l.basis ?? "lumpsum");
    if (rateOf(was) === rateOf(l) && sameBasis && chargeOf(was) === chargeOf(l)) return l;
    if (sameBasis && lineRate(was) !== lineRate(l)) checked.push(i);
    return { ...l, priceByHand: true };
  });
  const now = { ...data, buyingLines: lines };
  const marked = [...linesToRecheck(now), ...linesPricedForOther(now)];
  return withRatesHeld(lines, checked.filter((i) => marked.includes(i)), now);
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

const tariffKindOf = (line: CostLine): string | null => {
  const kind = lineTariffKind(line);
  return kind === "collection" ? "collections" : kind;
};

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
