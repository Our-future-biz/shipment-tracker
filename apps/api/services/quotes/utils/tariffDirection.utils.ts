import { linesPricedForOther } from "../lib/tariffRoute";
import { isPlainObject } from "./quoteDocument.utils";

// A rail or ocean tariff is for import, export or both (Tariffs), and prices a quote only in the
// quote's Trade Direction. A buying line priced from one remembers the direction it was priced in
// (pricedDirection, set by the web's tariffRecheck stampDirection): once the quote's Trade Direction
// is another, its tariff is picked again or the line removed before the quote goes out - the same
// moves the margin and Shipping terms gates hold. Collection tariffs have no direction; lines priced
// before the direction was remembered are not known and not held.

const DIRECTION_PRICED = ["rail:", "ocean:"];

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

const directionOf = (data: Record<string, unknown>): "import" | "export" | null => {
  const direction = text(data.direction);
  return direction === "Import" ? "import" : direction === "Export" ? "export" : null;
};

/**
 * A road pricing settles a road rate that waited, and the notice that the road transport was left without
 * a price: the document keys that say so; none when there was neither.
 */
export function withoutRoadUpdates(data: Record<string, unknown>): { tariffUpdates?: unknown[]; tariffMissing?: unknown[] } {
  const withoutRoad = (list: unknown[]) => list.filter((u) => !isPlainObject(u) || u.kind !== "road");
  return {
    ...(Array.isArray(data.tariffUpdates) ? { tariffUpdates: withoutRoad(data.tariffUpdates) } : {}),
    ...(Array.isArray(data.tariffMissing) ? { tariffMissing: withoutRoad(data.tariffMissing) } : {}),
  };
}

// Whether a new rate still waits in a document: a buying line is priced from the old one - of the update's
// own pick, when it is for one (pickId) - or, for a road rate, the quote has road lines.
function waitsIn(data: Record<string, unknown>): (update: Record<string, unknown>) => boolean {
  const linesOf = (side: unknown) => (Array.isArray(side) ? side.filter(isPlainObject) : []);
  const buying = linesOf(data.buyingLines);
  const hasRoadLine = [...buying, ...linesOf(data.sellingLines)].some((line) => text(line.tariffRef).startsWith("trucking:"));
  return (u) => (u.kind === "road" ? hasRoadLine : buying.some((l) => text(l.tariffRef) === text(u.oldRef) && (!text(u.pickId) || text(l.pickId) === text(u.pickId))));
}

/**
 * Why the quote can't go out for a new tariff rate not approved yet (lib/tariffOvernight); null when
 * none waits. A rate waits while a buying line is still priced from the lapsed tariff - a selling line
 * copied from it may keep its tag - and a road rate while the quote has road lines (twin of the web's
 * sales/_lib/tariffUpdates.ts waitingTariffUpdates).
 */
export function tariffUpdateGateMessage(data: unknown): string | null {
  if (!isPlainObject(data) || !Array.isArray(data.tariffUpdates)) return null;
  const waiting = data.tariffUpdates.filter(isPlainObject).filter(waitsIn(data));
  if (!waiting.length) return null;
  return `${waiting.length === 1 ? "A tariff has" : `${waiting.length} tariffs have`} a new rate — approve it in Pricing, or pick another tariff, before the quote goes out`;
}

/**
 * The document a save writes, with the new tariff rates that still wait in it (SAL#10). A save of
 * the editor's copy takes its tariffUpdates as sent - approving a rate takes it off in the same change
 * as the lines it prices, and a rate whose lines are gone waits no more - but a rate the stored quote
 * has, and that the saved lines still wait for (tariffUpdateGateMessage's rule), stays: a document
 * sent without it would otherwise let a quote priced from a lapsed tariff go out.
 */
export function keepWaitingTariffUpdates(incoming: Record<string, unknown>, stored: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(stored.tariffUpdates)) return incoming;
  const sent = Array.isArray(incoming.tariffUpdates) ? incoming.tariffUpdates : [];
  const keyOf = (u: Record<string, unknown>) => `${text(u.oldRef)}#${text(u.pickId)}`;
  const sentKeys = new Set(sent.filter(isPlainObject).map(keyOf));
  const waits = waitsIn(incoming);
  const kept = stored.tariffUpdates.filter(isPlainObject).filter((u) => !sentKeys.has(keyOf(u)) && waits(u));
  return kept.length ? { ...incoming, tariffUpdates: [...sent, ...kept] } : incoming;
}

/**
 * Why the quote can't go out for a buying line whose tariff was asked for other details than the quote has
 * now - another port, address, cargo or containers (lib/tariffRoute linesPricedForOther); null when none is.
 */
export function tariffRecheckGateMessage(data: unknown): string | null {
  if (!isPlainObject(data) || !linesPricedForOther(data).length) return null;
  return "A buying line's tariff price was picked for other details of the quote - pick the tariff again in Pricing, or confirm that the rates still hold, before the quote goes out";
}

/** Why the quote can't go out for its lines priced in another Trade Direction than it has now; null when none is. */
export function tariffDirectionGateMessage(data: unknown): string | null {
  if (!isPlainObject(data) || !Array.isArray(data.buyingLines)) return null;
  const direction = directionOf(data);
  const other = data.buyingLines.filter(isPlainObject).filter((line) => {
    const ref = text(line.tariffRef);
    const priced = line.pricedDirection;
    return DIRECTION_PRICED.some((p) => ref.startsWith(p)) && (priced === "import" || priced === "export") && priced !== direction;
  });
  if (!other.length) return null;
  const was = other[0]!.pricedDirection === "import" ? "an import" : "an export";
  const now = direction ? `now an ${direction}` : "without a Trade Direction";
  const lines = other.length === 1 ? "A buying line was" : `${other.length} buying lines were`;
  return `${lines} priced from ${was} tariff, and the quote is ${now} — pick the tariff again under Tariffs available, or remove the line${other.length === 1 ? "" : "s"}`;
}
