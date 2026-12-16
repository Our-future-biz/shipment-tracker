import type { GateEvent, GateHandover } from "../schemas/gateMovement.schema";

// How long the warehouse keeps a driver's personal data (Test Council S5-Q3, answer (b)): the driver's
// name, the last characters of the ID document and the drawn signature were kept with no end date,
// while Trucking erases its drivers' data 12 months after the delivery. Now the warehouse does the
// same 12 months after the WH release - unless an exception (a claim) is still open on the record.
// The plate, the day, who released and how the plate compared stay: they are not the driver's.
// The privacy notice for drivers at the gate is the lawyer's text and is not part of this. Pure.

export const HANDOVER_KEPT_MONTHS = 12;
/** What the History reads where a driver's name or ID characters stood. */
export const REMOVED = "(removed)";

/** The same moment `months` calendar months earlier (the last day of a shorter month). As Trucking counts it. */
export function monthsBefore(now: Date, months: number): Date {
  const d = new Date(now.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

/** The hand-over is past its period and still holds the driver's data. */
export function handoverDue(h: GateHandover | null | undefined, now: Date): boolean {
  if (!h || h.erasedAt) return false;
  const at = Date.parse(h.at);
  return Number.isFinite(at) && at < monthsBefore(now, HANDOVER_KEPT_MONTHS).getTime();
}

// ---- what holds the erasing (Review 5, M3) ----
// The signature is the proof of who took the cargo: a claim that it went to the wrong party comes by
// e-mail or lives in Shipments, months after the release, with no exception open on the gate record.
// So the driver's details stay while (a) a manager marked the hand-over "keep for a claim", (b) the
// record has an exception open, or resolved in the last 12 months, or (c) its shipment has a claim
// open in Shipments - and while Shipments cannot be asked. Whether the signature is erased at all
// after 12 months is the owner's and the lawyer's question; this is the rule as answered ((b)).

export const KEEP_REASON_MIN = 5;
export const KEEP_REASON_MAX = 300;
export const HANDOVER_KEPT_EVENT = "handoverKept";
export const HANDOVER_KEEP_ENDED_EVENT = "handoverKeepEnded";

/** Why this hand-over cannot be marked "keep for a claim" (or the mark taken off) so, or null. */
export function keepRefusal(h: GateHandover | null | undefined, keep: boolean, isManager: boolean, reason: string | undefined): { denied: string } | { refused: string } | null {
  if (!isManager) return { denied: "Only a manager keeps a hand-over for a claim, or ends that" };
  if (!h) return { refused: "This record has no hand-over: the cargo was not released to a driver here" };
  if (h.erasedAt) return { refused: "The driver's details of this hand-over were removed already" };
  if (keep && h.keptForClaim) return { refused: `This hand-over is kept for a claim already (${h.keptForClaim.by || "a manager"}: ${h.keptForClaim.reason})` };
  if (!keep && !h.keptForClaim) return { refused: "This hand-over is not kept for a claim" };
  const why = (reason ?? "").trim();
  if (why.length < KEEP_REASON_MIN) return { refused: keep ? `Say which claim it is kept for (at least ${KEEP_REASON_MIN} characters)` : `Say why it is no longer needed (at least ${KEEP_REASON_MIN} characters)` };
  if (why.length > KEEP_REASON_MAX) return { refused: `Keep the reason to ${KEEP_REASON_MAX} characters` };
  return null;
}

/** The hand-over with the mark set (who, when, why) or taken off; checked by keepRefusal first. */
export const withKeep = (h: GateHandover, keep: boolean, by: string, reason: string, at: Date): GateHandover => {
  const { keptForClaim: _kept, ...rest } = h;
  return keep ? { ...rest, keptForClaim: { by, at: at.toISOString(), reason: reason.trim() } } : rest;
};

/** The History line of the mark set or taken off. */
export const keepEvent = (keep: boolean, by: string, reason: string, at: Date): GateEvent =>
  keep
    ? { kind: HANDOVER_KEPT_EVENT, label: "Hand-over kept for a claim: the driver's details are not removed", at: at.toISOString(), by, detail: reason.trim() }
    : { kind: HANDOVER_KEEP_ENDED_EVENT, label: "Hand-over no longer kept for a claim", at: at.toISOString(), by, detail: reason.trim() };

/**
 * Whether the retention may erase this hand-over now: past its period, not marked "keep for a claim",
 * and its shipment has no claim open. `claimOpen`: true, false, or null when Shipments could not be
 * asked - not knowing keeps it. A record with no shipment has no claim file to ask.
 */
export function mayErase(h: GateHandover | null | undefined, now: Date, shipmentId: string | null, claimOpen: boolean | null): boolean {
  if (!handoverDue(h, now) || h!.keptForClaim) return false;
  return !shipmentId || claimOpen === false;
}

/** The hand-over without the driver's name, ID characters and signature; the plate and the day stay. */
export const erasedHandover = (h: GateHandover, now: Date): GateHandover => ({ ...h, driver: "", idLast: "", signature: "", erasedAt: now.toISOString() });

/** The words a WH release's History line names its driver by: "taken by Jan Novák · 1AB2345 · ID …1234" (releaseProof handoverWords). */
const DRIVER_WORDS = /taken by (?!\(removed\))(.+?) · (.+) · ID …([A-Za-z0-9]+)/;

/** A WH release's History line older than `before` that still names its driver. */
export const oldDriverLine = (e: Pick<GateEvent, "kind" | "at" | "detail">, before: Date): boolean =>
  e.kind === "impRelease" && Date.parse(e.at) < before.getTime() && DRIVER_WORDS.test(e.detail ?? "");

/**
 * The record's History without the drivers of its WH releases older than `before` (review of Test Council
 * system-26): a voided release takes its hand-over off the record, so the erasing above - which reads the names
 * from the record's hand-over - never found it, and the driver's name and ID characters stayed in History for good.
 * Read from the line itself; the plate (and why another truck came) stays. A line of a later release is not touched.
 */
export function eventsWithoutOldDrivers(events: readonly GateEvent[], before: Date): GateEvent[] {
  return events.map((e) => (oldDriverLine(e, before) ? { ...e, detail: e.detail!.replace(DRIVER_WORDS, `taken by ${REMOVED} · $2 · ID ${REMOVED}`) } : e));
}

/**
 * The record's History without that driver: the release's line said "taken by Jan Novák · 1AB2345 ·
 * ID …1234" (releaseProof handoverWords). The name and the ID characters go; the plate stays.
 */
export function eventsWithoutDriver(events: readonly GateEvent[], h: Pick<GateHandover, "driver" | "idLast">): GateEvent[] {
  const name = h.driver.trim();
  const id = h.idLast.trim();
  return events.map((e) => {
    if (!e.detail || !e.detail.includes("taken by ")) return e;
    let detail = e.detail;
    if (name) detail = detail.split(`taken by ${name}`).join(`taken by ${REMOVED}`);
    if (id) detail = detail.split(`ID …${id}`).join(`ID ${REMOVED}`);
    return detail === e.detail ? e : { ...e, detail };
  });
}
