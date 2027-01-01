import type { NoticeLanguage } from "@/lib/customerDraft";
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

/** The words of a schedule, in each language it is sent in (Council Outlay 19, S5). Short headings: the PDF's columns are narrow. */
const WORDS = {
  en: {
    title: "sailing schedule",
    all: "Sailing schedule",
    asOf: (day: string) => `As of ${day}`,
    none: "No sailing open for booking at the moment.",
    columns: { sailing: "Sailing", cutoff: "Cargo in by", documents: "Documents by", departure: "Departure", eta: "ETA", atHub: "Available at hub" },
    line: (r: ScheduleRow, docs: boolean) => `cargo in by ${r.cutoff},${docs ? ` documents by ${r.documents},` : ""} departure ${r.departure}, ETA ${r.eta}, available at the hub ${r.atHub}`,
  },
  cs: {
    title: "harmonogram odjezdů",
    all: "Harmonogram odjezdů",
    asOf: (day: string) => `Stav k ${day}`,
    none: "V tuto chvíli není k rezervaci otevřený žádný odjezd.",
    columns: { sailing: "Spoj", cutoff: "Náklad do", documents: "Dokumenty do", departure: "Odjezd", eta: "ETA", atHub: "V hubu od" },
    line: (r: ScheduleRow, docs: boolean) => `náklad do ${r.cutoff},${docs ? ` dokumenty do ${r.documents},` : ""} odjezd ${r.departure}, ETA ${r.eta}, v hubu od ${r.atHub}`,
  },
} as const satisfies Record<NoticeLanguage, unknown>;
export const scheduleWords = (s: Pick<Schedule, "language">) => WORDS[s.language ?? "en"];

export interface Schedule {
  /** The language it is written in; English when left out. */
  language?: NoticeLanguage;
  /** The service's name alone, over its part of a schedule of several services. */
  service?: string;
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

export const routeOf = (s: ScheduleSailing): string => [s.pol, s.pod, s.hub].filter(Boolean).join(" → ");

/**
 * The arrival a customer is told: the ATA or the carrier's ETA with the hub day from it, else the estimate from the
 * service's transit days (carrierEta).
 */
export const arrivalToSend = (s: ScheduleSailing): { eta: string | null | undefined; atHub: string | null | undefined } => {
  const carrier = s.masterJobArrival?.actualArrival || carrierEta(s.masterJobArrival, s.departureDate);
  return carrier ? { eta: carrier, atHub: s.masterJobArrival?.availableAtHub } : { eta: s.etaPort, atHub: s.availableAtHub };
};

/**
 * The schedule of a service's bookable sailings. A sailing's ports are its own (Edit sailing changes them): one route on
 * top only when every sailing listed takes it - else each row names its own, never the first sailing's over the others.
 */
export function scheduleOf(serviceName: string, sailings: readonly ScheduleSailing[], today: string, fmt: (d: string) => string, direction?: string | null, language: NoticeLanguage = "en"): Schedule {
  const next = bookableSailings(sailings, today);
  const routes = next.map(routeOf);
  const rowRoutes = new Set(routes).size > 1;
  return {
    language,
    service: serviceName,
    title: `${serviceName} — ${WORDS[language].title}`,
    route: rowRoutes ? "" : (routes[0] ?? ""),
    rowRoutes,
    withDocuments: next.some((s) => !!s.docsCutoffDate),
    madeOn: fmt(today),
    note: scheduleNote(direction, language),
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
const SCHEDULE_NOTE_CS = "Plánovaná data, dopravce je může změnit. „Náklad do“ je termín, do kdy musí být zboží v našem skladu.";
const SCHEDULE_NOTE_IMPORT_CS = "Plánovaná data, dopravce je může změnit. „Náklad do“ je termín, do kdy musí být zboží ve skladu našeho agenta v zemi odeslání.";
/** The footnote of a service's schedule, by its direction. */
export const scheduleNote = (direction: string | null | undefined, language: NoticeLanguage = "en"): string => {
  const isImport = (direction ?? "").trim().toLowerCase() === "import";
  if (language === "cs") return isImport ? SCHEDULE_NOTE_IMPORT_CS : SCHEDULE_NOTE_CS;
  return isImport ? SCHEDULE_NOTE_IMPORT : SCHEDULE_NOTE;
};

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

const rowLines = (s: Schedule): string[] =>
  s.rows.length ? s.rows.map((r) => `${r.sailing}${s.rowRoutes && r.route ? ` (${r.route})` : ""}: ${scheduleWords(s).line(r, s.withDocuments)}`) : [scheduleWords(s).none];

/** The schedule as plain text, for an e-mail. */
export const scheduleText = (s: Schedule): string => [s.title, ...(s.route ? [s.route] : []), scheduleWords(s).asOf(s.madeOn), "", ...rowLines(s), "", s.note].join("\n");

/**
 * The schedules of several services as one text (Council Outlay 19, S5): the day once on top, then each service with its own
 * route and footnote - an import's cargo goes to the agent's warehouse, an export's to ours. One alone reads as its own schedule.
 */
export function schedulesText(list: readonly Schedule[]): string {
  const [first] = list;
  if (!first) return "";
  if (list.length === 1) return scheduleText(first);
  return [scheduleWords(first).all, scheduleWords(first).asOf(first.madeOn), ...list.map((s) => ["", s.service || s.title, ...(s.route ? [s.route] : []), ...rowLines(s), s.note].join("\n"))].join("\n");
}

/** The open services with a sailing a customer can still book, in the order given, each as its schedule; the others by name, as those with nothing to send. */
export function allSchedules(
  services: readonly { id: string; name: string; direction?: string | null; closedAt?: string | null }[],
  sailings: readonly (ScheduleSailing & { serviceId: string })[],
  today: string,
  fmt: (d: string) => string,
  language: NoticeLanguage,
): { toSend: { id: string; schedule: Schedule }[]; nothing: string[] } {
  const open = services.filter((s) => !s.closedAt);
  const made = open.map((s) => ({ id: s.id, schedule: scheduleOf(s.name, sailings.filter((x) => x.serviceId === s.id), today, fmt, s.direction, language) }));
  return { toSend: made.filter((m) => m.schedule.rows.length > 0), nothing: made.filter((m) => m.schedule.rows.length === 0).map((m) => m.schedule.service!) };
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
