import { lineTariffKind } from "./tariffRecheck";
import type { CostLine, SalesQuoteData, TariffMissing } from "./types";

// Transport the overnight tariff check left without a valid price (data.tariffMissing): its lines
// removed, or kept while today's rate is not known. Pricing says so until that transport is priced again
// or the user dismisses it. A notice only: it does not hold the quote.

type Quote = Pick<SalesQuoteData, "tariffMissing" | "buyingLines">;

const kindOf = (line: CostLine): TariffMissing["kind"] | null => (line.tariffRef?.startsWith("trucking:") ? "road" : lineTariffKind(line));

// Whether a line is of the tariff a notice names - and of its pick, when it names one of several.
const isLineOf = (missing: TariffMissing, line: CostLine) => line.tariffRef === missing.ref && (!missing.pickId || line.pickId === missing.pickId);

// A line kept without a price is told of while it is on the quote; removed road transport until there is some again.
const stillMissing = (missing: TariffMissing, lines: readonly CostLine[]): boolean =>
  missing.why === "unchecked"
    ? lines.some((l) => (missing.kind === "road" ? kindOf(l) === "road" : isLineOf(missing, l)))
    : missing.kind !== "road" || !lines.some((l) => kindOf(l) === "road");

/** The transport to tell of in Pricing. */
export const shownTariffMissing = (data: Quote): TariffMissing[] => (data.tariffMissing ?? []).filter((m) => stillMissing(m, data.buyingLines ?? []));

/** The indexes of the buying lines kept without a price for today. */
export function linesUnchecked(data: Quote): number[] {
  const kept = shownTariffMissing(data).filter((m) => m.why === "unchecked");
  return (data.buyingLines ?? []).flatMap((l, i) => (kept.some((m) => isLineOf(m, l)) ? [i] : []));
}

/** What is left to tell of once `gone` is dismissed; undefined when nothing is. */
export function withoutMissing(data: Quote, gone: TariffMissing): TariffMissing[] | undefined {
  const left = (data.tariffMissing ?? []).filter((m) => m !== gone);
  return left.length ? left : undefined;
}

// Of two legs, which one a removed transport was, as its name says it (tariffRecheck legOfLine).
const LEG = /^(Delivery|Collection) /;
const legOf = (text: string | undefined) => LEG.exec(text ?? "")?.[1];

/**
 * The change a pick of a `kind` of tariff makes, its line `priced`, the buying lines then `after`: one
 * transport taken off is priced again - of collections one of the same leg - and lines `after` no longer
 * has are not told of. The other removed ones stay told of, and all of them when the pick priced again
 * a line that had such a tariff (`before`): nothing taken off came back. What was told of that line
 * itself goes, known by its pick, or by its name when it has none - another delivery of the same tariff
 * is still to be priced.
 */
export function missingAfterPick(
  data: Quote,
  kind: TariffMissing["kind"],
  before: CostLine | undefined,
  priced: CostLine | undefined,
  after: readonly CostLine[],
): Pick<SalesQuoteData, "tariffMissing"> {
  if (!data.tariffMissing?.length) return {};
  const removed = before && kindOf(before) === kind ? [] : data.tariffMissing.filter((m) => m.kind === kind && m.why === "removed");
  const leg = kind === "collection" ? legOf(priced?.description) : undefined;
  const back = removed.find((m) => m.name === priced?.description) ?? removed.find((m) => legOf(m.name) === leg) ?? (leg ? removed.find((m) => !legOf(m.name)) : removed[0]);
  const repriced = (m: TariffMissing) =>
    m.why === "unchecked" && !!before && isLineOf(m, before) && (!!m.pickId || (m.name === before.description && !after.some((l) => l !== priced && isLineOf(m, l) && l.description === m.name)));
  const left = data.tariffMissing.filter((m) => m !== back && !repriced(m) && (m.kind !== kind || m.why === "removed" || stillMissing(m, after)));
  return { tariffMissing: left.length ? left : undefined };
}

/** The notice's heading. */
export const missingTitle = (missing: TariffMissing): string =>
  missing.why === "removed" ? `"${missing.name}" was taken off the quote` : `"${missing.name}" has no price for today`;
