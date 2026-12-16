// The stock count on the phone (Owl Council 2, W13): what a scanned label is expected to be and where,
// and the count's words. The server keeps the count and judges each scan; this only says it. Pure.

import type { interfaces } from "@/lib/api/client";
import { normalizeScan } from "../../_lib/worklist";

type Count = interfaces.StockCountItem;
type Line = interfaces.StockCountLineItem;

/** The longest place the count takes (the server's LOCATION_MAX, as long as a tally's or a receipt's location may be). */
export const STOCK_COUNT_PLACE_MAX = 100;

/** A place as compared: upper case, no blanks. */
export const normalizeLocation = (location: string | null | undefined): string => (location ?? "").toUpperCase().replace(/\s+/g, "");

/** The count's expected line a scan stands for: by the gate record the label was read as, else by its job. */
export function expectedOfScan(count: Pick<Count, "expected">, code: string, movementId: string | null): interfaces.StockCountExpectedItem | null {
  if (movementId) {
    const byMovement = count.expected.find((e) => e.movementId === movementId);
    if (byMovement) return byMovement;
  }
  // Both sides as a scan is read (no dashes, dots, slashes or blanks): "TESTCNT1" is job "TEST-CNT-1" (WHC-1531).
  const c = normalizeScan(code);
  return (c && count.expected.find((e) => normalizeScan(e.job) === c)) || null;
}

/** The line a scan left, in words. */
export function scanWords(line: Line): string {
  switch (line.state) {
    case "found":
      return `${line.job}: in its place, ${line.foundLocation}`;
    case "moved":
      return `${line.job}: moved - recorded at ${line.recordedLocation}, found at ${line.foundLocation}`;
    case "extra":
      return `${line.job}: found at ${line.foundLocation}${line.recordedLocation ? `, recorded at ${line.recordedLocation}` : ", recorded at no place"}`;
    default:
      return `${line.code}: no stock line has this label - found at ${line.foundLocation}`;
  }
}

export const SCAN_TONE: Record<Line["state"], "green" | "amber" | "red" | "slate"> = { found: "green", moved: "amber", extra: "amber", unknown: "red" };

/** How far the count is: "3 of 12 counted · 1 moved · 1 found here · 1 unknown label". */
export function progressWords(s: Count["summary"]): string {
  return [
    `${s.counted} of ${s.expected} counted`,
    s.moved ? `${s.moved} moved` : "",
    s.extra ? `${s.extra} found here` : "",
    s.unknown ? `${s.unknown} unknown ${s.unknown === 1 ? "label" : "labels"}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What a finished count says. */
export function finishedWords(count: Pick<Count, "summary" | "placesCorrected" | "zone">): string {
  const s = count.summary;
  const where = count.zone ? `zone ${count.zone}` : "every location";
  const missing = s.missing.length === 0 ? "nothing is missing" : `${s.missing.length} ${s.missing.length === 1 ? "line is" : "lines are"} missing`;
  const places = count.placesCorrected === 0 ? "no place needed correcting" : `${count.placesCorrected} ${count.placesCorrected === 1 ? "place was" : "places were"} corrected`;
  return `Count of ${where} finished: ${s.counted} of ${s.expected} counted, ${missing}, ${places}.`;
}

/** The place to start typing with: the zone's code and a dash. */
export const placeStart = (zone: string): string => (zone ? `${zone}-` : "");
