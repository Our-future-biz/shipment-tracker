import { carrierEta, cutoffState, cutoffText, sailingTitle, stageOf, type MasterJobArrival } from "./sailings";

// The schedule to send (Owl Council 2, S11: the cheapest selling tool here; the owner's answer: dates
// only). A service's next six sailings a customer can still book: cut-off, departure, ETA at the
// port and available at the hub. No room, no money. As text to copy into an e-mail, or a PDF.

export const SCHEDULE_SAILINGS = 6;

export interface ScheduleSailing {
  vessel: string;
  voyage: string;
  pol: string;
  pod: string;
  hub: string;
  stage?: string | null;
  cutoffDate: string | null;
  cutoffTime?: string;
  docsCutoffDate?: string | null;
  docsCutoffTime?: string;
  departureDate: string | null;
  etaPort?: string | null;
  availableAtHub?: string | null;
  /** The arrival its Master Job holds: the carrier's ETA, or the ATA. Known, it is what a customer is told, never the estimate. */
  masterJobArrival?: MasterJobArrival | null;
}

export interface ScheduleRow {
  sailing: string;
  /** Its own route: "Shanghai (CNSHA) → Hamburg (DEHAM) → Praha (CZPRG)". */
  route: string;
  /** When the cargo must be in by, with the hour where there is one. */
  cutoff: string;
  /** When the documents must be in by. */
  documents: string;
  departure: string;
  eta: string;
  atHub: string;
}

export interface Schedule {
  title: string;
  /**
   * The route every sailing listed takes, said once on top: "Shanghai (CNSHA) → Hamburg (DEHAM) → Praha (CZPRG)".
   * "" when they differ - then each row says its own (`rowRoutes`) - or with no sailing.
   */
  route: string;
  /** The sailings take different routes: each row says its own, and nothing is said on top. */
  rowRoutes: boolean;
  /** A sailing listed has a documents cut-off: their column is shown. */
  withDocuments: boolean;
  /** The day it was made, as the app writes dates. */
  madeOn: string;
  /** The footnote: where the cargo must be by the cut-off, by the service's direction (scheduleNote). */
  note: string;
  rows: ScheduleRow[];
}

/**
 * The sailings a customer can still book, soonest first, at most six: open for cargo, with a
 * departure from today on, and a cut-off not passed. One with no departure date is no promise and is
 * left out.
 */
export function bookableSailings<S extends ScheduleSailing>(sailings: readonly S[], today: string, count = SCHEDULE_SAILINGS): S[] {
  return sailings
    .filter((s) => stageOf(s) === "open" && !!s.departureDate && s.departureDate >= today && cutoffState(s.cutoffDate, today, s.cutoffTime) !== "passed")
    .sort((a, b) => a.departureDate!.localeCompare(b.departureDate!) || (a.cutoffDate ?? "").localeCompare(b.cutoffDate ?? ""))
    .slice(0, count);
}

const routeOf = (s: ScheduleSailing): string => [s.pol, s.pod, s.hub].filter(Boolean).join(" → ");

/**
 * The arrival a customer is told: the ATA or the carrier's ETA with the hub day from it, else the estimate from the
 * service's transit days (carrierEta).
 */
const arrivalToSend = (s: ScheduleSailing): { eta: string | null | undefined; atHub: string | null | undefined } => {
  const carrier = s.masterJobArrival?.actualArrival || carrierEta(s.masterJobArrival, s.departureDate);
  return carrier ? { eta: carrier, atHub: s.masterJobArrival?.availableAtHub } : { eta: s.etaPort, atHub: s.availableAtHub };
};

/**
 * The schedule of a service's bookable sailings. A sailing's ports are its own (Edit sailing changes them): one route on
 * top only when every sailing listed takes it - else each row names its own, never the first sailing's over the others.
 */
export function scheduleOf(serviceName: string, sailings: readonly ScheduleSailing[], today: string, fmt: (d: string) => string, direction?: string | null): Schedule {
  const next = bookableSailings(sailings, today);
  const routes = next.map(routeOf);
  const rowRoutes = new Set(routes).size > 1;
  return {
    title: `${serviceName} — sailing schedule`,
    route: rowRoutes ? "" : (routes[0] ?? ""),
    rowRoutes,
    withDocuments: next.some((s) => !!s.docsCutoffDate),
    madeOn: fmt(today),
    note: scheduleNote(direction),
    rows: next.map((s, i) => {
      const { eta, atHub } = arrivalToSend(s);
      return {
        sailing: sailingTitle(s),
        route: routes[i] ?? "",
        cutoff: cutoffText(s.cutoffDate, s.cutoffTime, fmt) || "—",
        documents: cutoffText(s.docsCutoffDate, s.docsCutoffTime, fmt) || "—",
        departure: fmt(s.departureDate!),
        eta: eta ? fmt(eta) : "—",
        atHub: atHub ? fmt(atHub) : "—",
      };
    }),
  };
}

export const SCHEDULE_NOTE = "Planned dates; they may change with the carrier. “Cargo in by” is when the cargo must be at our warehouse.";
/** An import box is filled by our agent at origin (Council Outlay 19, S5): the cargo goes to its warehouse, not ours. */
export const SCHEDULE_NOTE_IMPORT = "Planned dates; they may change with the carrier. “Cargo in by” is when the cargo must be at our agent's warehouse at origin.";
/** The footnote of a service's schedule, by its direction. */
export const scheduleNote = (direction: string | null | undefined): string => ((direction ?? "").trim().toLowerCase() === "import" ? SCHEDULE_NOTE_IMPORT : SCHEDULE_NOTE);

/**
 * What "Schedule to send" shows (Test Council S2-10): the sailings while they are still being read
 * are "loading", a read that failed is "failed" - never "no sailing is open for booking", which a
 * salesperson could pass on to a customer - and only a read list with nothing bookable is "empty".
 * Sailings already read stay shown while they are read again.
 */
export function scheduleView(read: { isLoading: boolean; isError: boolean }, schedule: Schedule): "loading" | "failed" | "empty" | "rows" {
  if (schedule.rows.length > 0) return "rows";
  if (read.isLoading) return "loading";
  if (read.isError) return "failed";
  return "empty";
}

/** Why a date of the schedule is a dash, one sentence for each of the service's transit days not set; [] when none is missing for it. */
export function missingDaysWords(service: { transitDays: number | null; hubDays: number | null }, rows: readonly ScheduleRow[]): string[] {
  const words: string[] = [];
  if (service.transitDays === null && rows.some((r) => r.eta === "—")) words.push("No transit days are set on the service, so a sailing without the carrier's ETA has none — a manager sets them with “Transit days”.");
  if (service.hubDays === null && rows.some((r) => r.eta !== "—" && r.atHub === "—")) words.push("No days to the hub are set on the service, so no sailing says when it is available at the hub — a manager sets them with “Transit days”.");
  return words;
}

/** The schedule as plain text, for an e-mail. */
export function scheduleText(s: Schedule): string {
  const lines = [s.title, ...(s.route ? [s.route] : []), `As of ${s.madeOn}`, ""];
  if (!s.rows.length) lines.push("No sailing open for booking at the moment.");
  for (const r of s.rows) lines.push(`${r.sailing}${s.rowRoutes && r.route ? ` (${r.route})` : ""}: cargo in by ${r.cutoff},${s.withDocuments ? ` documents by ${r.documents},` : ""} departure ${r.departure}, ETA ${r.eta}, available at the hub ${r.atHub}`);
  lines.push("", s.note);
  return lines.join("\n");
}

/**
 * "Import_from_Shanghai_schedule_2026-11-26". Czech letters lose their accents first, as the load
 * list's file name does (Test Council S2-11): "Import ze Šanghaje" is "Import_ze_Sanghaje_...", not
 * "Import_ze_anghaje_...".
 */
export const scheduleFileName = (serviceName: string, today: string) => {
  const name = serviceName
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return [name, "schedule", today].filter(Boolean).join("_");
};
