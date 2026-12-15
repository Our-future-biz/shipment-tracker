// A stock count of a zone on the phone (Owl Council 2, W13). Locations were free text and nobody
// counted. Now a count of a zone takes its open stock lines as they are recorded when it starts;
// the counter scans each label and confirms the place it stands in (or says the place it really is
// in); the count then lists what is missing (expected, never scanned) and what was found (scanned
// in the zone, though recorded elsewhere or nowhere), and finishing writes the places found onto
// the stock lines. Pure.

import type { StockCountExpected, StockCountLine } from "../schemas/warehouseStock.schema";

export const ZONE_MAX = 20;
/** As the receipt, the stripping tally and the floor keep a place (100): a place recorded there is never refused here. */
export const LOCATION_MAX = 100;
export const COUNT_LINES_MAX = 2000;

/** A place as compared: upper case, no blanks ("a-04 -2" → "A-04-2"). */
export const normalizeLocation = (location: string | null | undefined): string => (location ?? "").toUpperCase().replace(/\s+/g, "");

/** A zone's code as stored: "A". "" counts every location. */
export const normalizeZone = (zone: string | null | undefined): string => (zone ?? "").trim().toUpperCase();

/**
 * Whether a place lies in a zone: the zone's code, then a dash, a digit or nothing ("A-04-2", "A04",
 * "A" are in zone A; "AB-01" is not). Every place lies in the zone "".
 */
export function inZone(location: string, zone: string): boolean {
  const z = normalizeZone(zone);
  if (!z) return true;
  const loc = normalizeLocation(location);
  if (!loc.startsWith(z)) return false;
  const next = loc.charAt(z.length);
  return next === "" || next === "-" || /\d/.test(next);
}

/** An open stock line as a count reads it. */
export interface CountableLine {
  id: string;
  movementId: string | null;
  job: string;
  customer: string;
  pieces: number;
  location: string;
  status: string;
  closedAt: Date | null;
}

/** The line is still on the floor: not closed, not picked, not voided. */
export const lineOnHand = (l: Pick<CountableLine, "status" | "closedAt">): boolean => !l.closedAt && l.status !== "Picked" && l.status !== "Voided";

/** What a count of `zone` expects: the lines on hand recorded in it, by place then job. */
export function expectedOf(lines: readonly CountableLine[], zone: string): StockCountExpected[] {
  return lines
    .filter((l) => lineOnHand(l) && normalizeLocation(l.location) !== "" && inZone(l.location, zone))
    .map((l) => ({ lineId: l.id, movementId: l.movementId, job: l.job, customer: l.customer, pieces: l.pieces, location: l.location.trim() }))
    .sort((a, b) => normalizeLocation(a.location).localeCompare(normalizeLocation(b.location)) || a.job.localeCompare(b.job));
}

/**
 * A label's code or a job as compared: upper case, without blanks and the separators a scanner or a
 * typist drops (dashes, dots, slashes), as the phone reads a scan - so "TESTCNT1" is job "TEST-CNT-1" (WHC-1531).
 */
export const codeKey = (v: string | null | undefined): string => (v ?? "").toUpperCase().replace(/[\s\-\u2010-\u2015./]+/g, "");

/**
 * The stock line a scanned label stands for: the line on hand of the gate record the label was read
 * as (`movementId`), else the line on hand whose job is the code. null for a label no line on hand has.
 */
export function lineOfScan(lines: readonly CountableLine[], code: string, movementId: string | null | undefined): CountableLine | null {
  const onHand = lines.filter(lineOnHand);
  if (movementId) {
    const byMovement = onHand.find((l) => l.movementId === movementId);
    if (byMovement) return byMovement;
  }
  const c = codeKey(code);
  return (c && onHand.find((l) => codeKey(l.job) === c)) || null;
}

// ---- a job with more than one stock line (Test Council S5-20) ----
// A job that came in two deliveries has two stock lines. A typed job number always meant the first:
// the second scan replaced the first, one line was listed missing and the other moved to the wrong place.

/** The lines on hand a typed code may stand for: every line on hand of that job. */
export function linesOfCode(lines: readonly CountableLine[], code: string): CountableLine[] {
  const c = codeKey(code);
  return c ? lines.filter((l) => lineOnHand(l) && codeKey(l.job) === c) : [];
}

/**
 * Of several lines of one job, the one a typed job number means: the one recorded at the place given;
 * else the only one this count has not scanned yet. Null when it cannot be told - the counter is asked.
 */
export function lineOfJob(candidates: readonly CountableLine[], location: string, scannedLineIds: ReadonlySet<string>): CountableLine | null {
  const here = candidates.filter((l) => normalizeLocation(l.location) === normalizeLocation(location));
  if (here.length === 1) return here[0]!;
  const left = candidates.filter((l) => !scannedLineIds.has(l.id));
  return left.length === 1 ? left[0]! : null;
}

/** What the counter is told when a typed job number could be several lines. */
export const severalLinesWords = (candidates: readonly CountableLine[]): string =>
  `${candidates[0]?.job.trim() ?? "This job"} has ${candidates.length} stock lines on hand (${candidates.map((l) => l.location.trim() || "no place").join(", ")}): scan the label of the one you count, or type the job number at the place the line is recorded in.`;

/** Why this scan cannot be kept, or null. */
export function scanRefusal(input: { code?: string | null; location?: string | null }, finished: boolean): string | null {
  if (finished) return "This count is finished: start a new one.";
  if (!(input.code ?? "").trim()) return "Scan a label, or type its reference.";
  const location = normalizeLocation(input.location);
  if (!location) return "Say where it stands: confirm its place, or scan or type the place it is in.";
  if (location.length > LOCATION_MAX) return `Keep the place to ${LOCATION_MAX} characters.`;
  return null;
}

/**
 * The count's line for a scan: found where recorded, moved within the zone, extra (recorded elsewhere
 * or nowhere), or unknown (no line on hand). A line scanned again replaces its earlier scan.
 */
export function scanLine(
  count: { expected: readonly StockCountExpected[] },
  line: CountableLine | null,
  input: { code: string; location: string },
  by: string,
  at: Date,
): StockCountLine {
  const foundLocation = input.location.trim().toUpperCase();
  const base = { code: input.code.trim(), foundLocation, at: at.toISOString(), by };
  if (!line) return { ...base, lineId: null, movementId: null, job: "", recordedLocation: "", state: "unknown" };
  const expected = count.expected.some((e) => e.lineId === line.id);
  const same = normalizeLocation(line.location) === normalizeLocation(foundLocation);
  const state: StockCountLine["state"] = !expected ? "extra" : same ? "found" : "moved";
  return { ...base, lineId: line.id, movementId: line.movementId, job: line.job, recordedLocation: line.location.trim(), state };
}

/** The count's lines with a scan added: the same stock line (or, for an unknown label, the same code) scanned again replaces the earlier scan. */
export function withScan(lines: readonly StockCountLine[], scan: StockCountLine): StockCountLine[] {
  const same = (l: StockCountLine) => (scan.lineId ? l.lineId === scan.lineId : !l.lineId && codeKey(l.code) === codeKey(scan.code));
  return [...lines.filter((l) => !same(l)), scan];
}

export interface CountSummary {
  expected: number;
  /** Of the expected, those scanned (where recorded, or moved within the zone). */
  counted: number;
  found: number;
  moved: number;
  extra: number;
  unknown: number;
  /** Expected and never scanned. */
  missing: StockCountExpected[];
}

export function countSummary(count: { expected: readonly StockCountExpected[]; lines: readonly StockCountLine[] }): CountSummary {
  const scanned = new Set(count.lines.flatMap((l) => (l.lineId ? [l.lineId] : [])));
  const of = (state: StockCountLine["state"]) => count.lines.filter((l) => l.state === state).length;
  return {
    expected: count.expected.length,
    counted: count.expected.filter((e) => scanned.has(e.lineId)).length,
    found: of("found"),
    moved: of("moved"),
    extra: of("extra"),
    unknown: of("unknown"),
    missing: count.expected.filter((e) => !scanned.has(e.lineId)),
  };
}

// ---- missing after a finished count (Test Council S5-Q5, answer (c)) ----
// A line a finished count did not find was only listed on that count: it stayed on hand, releasable,
// and nobody was asked to look. Managers now get the list - each line a finished count missed that is
// still on hand and that no later count found - to find it or to confirm it gone. Nothing is held yet
// (answer (b), a "Missing" exception, waits until a few counts show how often a scan is simply missed).

/** A stock line a finished count did not find, for the managers' list. */
export interface MissingAfterCount {
  lineId: string;
  movementId: string | null;
  job: string;
  customer: string;
  pieces: number;
  /** Where the line is recorded now. */
  location: string;
  /** The count that missed it: its zone ("" = every location), when it was finished and by whom. */
  countId: string;
  zone: string;
  finishedAt: string;
  finishedBy: string;
}

/**
 * The lines still missing: for each finished count, newest first, what it expected and never scanned -
 * left out once the line is no longer on hand, or a count finished later scanned it. A line missed by
 * several counts is listed once, by the newest.
 */
export function missingAfterCounts(
  counts: readonly { id: string; zone: string; finishedAt: Date | null; finishedBy: string; expected: readonly StockCountExpected[]; lines: readonly StockCountLine[] }[],
  onHand: readonly CountableLine[],
): MissingAfterCount[] {
  const finished = counts.filter((c): c is (typeof counts)[number] & { finishedAt: Date } => !!c.finishedAt).sort((a, b) => b.finishedAt.getTime() - a.finishedAt.getTime());
  const here = new Map(onHand.filter(lineOnHand).map((l) => [l.id, l]));
  const foundLater = new Set<string>();
  const out = new Map<string, MissingAfterCount>();
  for (const c of finished) {
    for (const e of countSummary(c).missing) {
      const line = here.get(e.lineId);
      if (!line || foundLater.has(e.lineId) || out.has(e.lineId)) continue;
      out.set(e.lineId, { lineId: e.lineId, movementId: line.movementId, job: line.job, customer: line.customer, pieces: line.pieces, location: line.location.trim(), countId: c.id, zone: c.zone, finishedAt: c.finishedAt.toISOString(), finishedBy: c.finishedBy });
    }
    // What this count scanned was found at its time: an older count's "missing" of the same line is over.
    for (const l of c.lines) if (l.lineId) foundLater.add(l.lineId);
  }
  return [...out.values()];
}

/** The places a finished count writes: each line found away from its recorded place - moved within the zone, or found extra. */
export const placesToCorrect = (lines: readonly StockCountLine[]): StockCountLine[] =>
  lines.filter((l) => !!l.lineId && (l.state === "moved" || l.state === "extra") && normalizeLocation(l.foundLocation) !== normalizeLocation(l.recordedLocation));
