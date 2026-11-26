import { sailingTitle, stageOf } from "./sailings";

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
  departureDate: string | null;
  etaPort?: string | null;
  availableAtHub?: string | null;
}

export interface ScheduleRow {
  sailing: string;
  cutoff: string;
  departure: string;
  eta: string;
  atHub: string;
}

export interface Schedule {
  title: string;
  /** "Shanghai (CNSHA) → Hamburg (DEHAM) → Praha (CZPRG)", from the next sailing; "" with none. */
  route: string;
  /** The day it was made, as the app writes dates. */
  madeOn: string;
  rows: ScheduleRow[];
}

/**
 * The sailings a customer can still book, soonest first, at most six: open for cargo, with a
 * departure from today on, and a cut-off not passed. One with no departure date is no promise and is
 * left out.
 */
export function bookableSailings<S extends ScheduleSailing>(sailings: readonly S[], today: string, count = SCHEDULE_SAILINGS): S[] {
  return sailings
    .filter((s) => stageOf(s) === "open" && !!s.departureDate && s.departureDate >= today && (!s.cutoffDate || s.cutoffDate >= today))
    .sort((a, b) => a.departureDate!.localeCompare(b.departureDate!) || (a.cutoffDate ?? "").localeCompare(b.cutoffDate ?? ""))
    .slice(0, count);
}

export function scheduleOf(serviceName: string, sailings: readonly ScheduleSailing[], today: string, fmt: (d: string) => string): Schedule {
  const next = bookableSailings(sailings, today);
  const first = next[0];
  return {
    title: `${serviceName} — sailing schedule`,
    route: first ? [first.pol, first.pod, first.hub].filter(Boolean).join(" → ") : "",
    madeOn: fmt(today),
    rows: next.map((s) => ({
      sailing: sailingTitle(s),
      cutoff: s.cutoffDate ? fmt(s.cutoffDate) : "—",
      departure: fmt(s.departureDate!),
      eta: s.etaPort ? fmt(s.etaPort) : "—",
      atHub: s.availableAtHub ? fmt(s.availableAtHub) : "—",
    })),
  };
}

export const SCHEDULE_NOTE = "Planned dates; they may change with the carrier. The cut-off is the day the cargo must be at our warehouse.";

/** The schedule as plain text, for an e-mail. */
export function scheduleText(s: Schedule): string {
  const lines = [s.title, ...(s.route ? [s.route] : []), `As of ${s.madeOn}`, ""];
  if (!s.rows.length) lines.push("No sailing open for booking at the moment.");
  for (const r of s.rows) lines.push(`${r.sailing}: cut-off ${r.cutoff}, departure ${r.departure}, ETA ${r.eta}, available at the hub ${r.atHub}`);
  lines.push("", SCHEDULE_NOTE);
  return lines.join("\n");
}

/** "Import_from_Shanghai_schedule_2026-11-26" */
export const scheduleFileName = (serviceName: string, today: string) => `${serviceName.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "")}_schedule_${today}`;
