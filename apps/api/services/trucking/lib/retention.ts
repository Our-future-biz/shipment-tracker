import type { AvizaceRecord } from "../interfaces/avizace.interfaces";
import type { ReturnRecord } from "./tripCharges";
import type { TruckingEventPayload, TruckingFieldChange } from "../schemas/truckingEvent.schema";

// How long Trucking keeps personal data (Owl Council 3, C9 · D29 (a)). Pure: the retention job
// (services/retention.service) and the haulier's pages go by these.
//  - The stop contacts (name and phone), the delivery notice's contact, the consignee's contact a
//    return to the sender keeps and the driver's name and phone: 12 months after the delivery (or
//    the cancellation), in the consignment, the trip and their history alike.
//  - The IP address and browser of a portal login: 6 months.
//  - Transport orders, CMR, PODs (Trucking's copy and the job's) and haulier invoices: 10 years -
//    they are evidence and accounting records, so the job never touches them.
// The haulier sees a stop's contacts only until 14 days after the delivery: the link and the
// portal stop showing them, and its copy of the order is printed without them.

export const CONTACTS_KEPT_MONTHS = 12;
/** After an exception or a claim of the job is closed its contacts stay this long: the insurer may still ask (Owl Council 4, K24). To be confirmed with the insurer. */
export const CLAIM_KEPT_MONTHS = 12;
export const PORTAL_IP_KEPT_MONTHS = 6;
/** An update sent to the job: a copy of what the job has, kept to look back at (Owl Council 4, K34). */
export const SENT_UPDATES_KEPT_MONTHS = 12;
export const DOCUMENTS_KEPT_YEARS = 10;
export const CONTACTS_SHOWN_DAYS = 14;

/** What the history keeps for a driver's name or phone changed (C9: "driver changed", not the values). */
export const NOT_KEPT = "(not kept)";
/** What a value taken out of the history after the retention period reads. */
export const REMOVED = "(removed)";

/** The same moment `months` calendar months earlier (the last day of a shorter month). */
export function monthsBefore(now: Date, months: number): Date {
  const d = new Date(now.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

/** When a consignment was finished for the retention clock: delivered, else cancelled; null while open. */
export const finishedAt = (c: { deliveredAt: Date | null; cancelledAt: Date | null }): Date | null => c.deliveredAt ?? c.cancelledAt ?? null;

/** Whether the haulier still sees the stop contacts: not once cancelled, nor 14 days after the delivery. */
export function contactsShown(c: { deliveredAt: Date | null; cancelledAt: Date | null }, now: Date = new Date()): boolean {
  if (c.cancelledAt) return false;
  if (!c.deliveredAt) return true;
  return now.getTime() - c.deliveredAt.getTime() < CONTACTS_SHOWN_DAYS * 86_400_000;
}

/** A stop without its contact name and phone. */
export const withoutContact = <S extends { contactName: string; contactPhone: string }>(s: S): S => ({ ...s, contactName: "", contactPhone: "" });

/** A delivery notice without who was told. */
export const avizaceWithoutContact = (a: AvizaceRecord | null): AvizaceRecord | null => (a ? { ...a, contact: "" } : a);

/** A return to the sender without the contact of the consignee's stop it keeps (an undo puts that stop back). */
export const returnedWithoutContact = (r: ReturnRecord | null): ReturnRecord | null => (r?.delivery ? { ...r, delivery: withoutContact(r.delivery) } : r);

/** A consignment without its stop contacts (and the delivery notice's contact, where it has one). */
export function consignmentWithoutContacts<C extends { pickup: { contactName: string; contactPhone: string }; delivery: { contactName: string; contactPhone: string } }>(c: C): C {
  const out = { ...c, pickup: withoutContact(c.pickup), delivery: withoutContact(c.delivery) };
  if ("avizace" in c) (out as unknown as { avizace: AvizaceRecord | null }).avizace = avizaceWithoutContact((c as unknown as { avizace: AvizaceRecord | null }).avizace);
  return out;
}

/** Whether a consignment still holds a stop contact or a delivery notice contact. */
export function holdsContacts(c: { pickup: { contactName: string; contactPhone: string }; delivery: { contactName: string; contactPhone: string }; avizace: AvizaceRecord | null }): boolean {
  return !!(c.pickup.contactName || c.pickup.contactPhone || c.delivery.contactName || c.delivery.contactPhone || c.avizace?.contact);
}

const DRIVER_FIELDS = ["driverName", "driverPhone"] as const;

/** A trip edit's changes as the history keeps them: a driver's name or phone changed, not the values (C9). */
export function driverValuesNotKept(changes: Record<string, TruckingFieldChange>): Record<string, TruckingFieldChange> {
  const out = { ...changes };
  for (const k of DRIVER_FIELDS) if (k in out) out[k] = { before: NOT_KEPT, after: NOT_KEPT };
  return out;
}

/** The field names a trip edit's summary lists: the driver's two as one "driver". */
export function changedFieldsText(keys: string[]): string {
  const named = keys.map((k) => (DRIVER_FIELDS.includes(k as (typeof DRIVER_FIELDS)[number]) ? "driver" : k));
  return [...new Set(named)].join(", ");
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A stop's value without its contact name and phone (only the fields it has). */
const stopWithoutContact = (v: Record<string, unknown>) => ({ ...v, ...("contactName" in v ? { contactName: "" } : {}), ...("contactPhone" in v ? { contactPhone: "" } : {}) });

/** A value with its personal fields taken out: a stop's contact, a delivery notice's contact, a return's consignee contact. */
function scrubValue(field: string, v: unknown): unknown {
  if (!isRecord(v)) return v;
  if ((field === "pickup" || field === "delivery") && ("contactName" in v || "contactPhone" in v)) return stopWithoutContact(v);
  if (field === "avizace" && "contact" in v) return { ...v, contact: "" };
  if (field === "returned" && isRecord(v.delivery)) return { ...v, delivery: stopWithoutContact(v.delivery) };
  return v;
}

const removed = (v: unknown) => (v === null || v === "" || v === NOT_KEPT || v === REMOVED ? v : REMOVED);

/**
 * A history entry with the personal data taken out once its consignment or trip is past the
 * retention period: driver values, stop contacts, the delivery notice's contact (also in its
 * summary). Null when there is nothing to take out.
 */
export function scrubbedPayload(kind: string, payload: TruckingEventPayload): TruckingEventPayload | null {
  const changes: Record<string, TruckingFieldChange> = {};
  for (const [field, ch] of Object.entries(payload.changes ?? {})) {
    changes[field] = DRIVER_FIELDS.includes(field as (typeof DRIVER_FIELDS)[number])
      ? { before: removed(ch.before), after: removed(ch.after) }
      : { before: scrubValue(field, ch.before), after: scrubValue(field, ch.after) };
  }
  let summary = payload.summary;
  if (kind === "avizace_recorded" && summary) {
    const contacts = [payload.changes?.avizace?.after, payload.changes?.avizace?.before]
      .map((a) => (isRecord(a) && typeof a.contact === "string" ? a.contact : ""))
      .filter(Boolean);
    for (const c of contacts) summary = summary.split(` to ${c}`).join("");
  }
  const next: TruckingEventPayload = { ...payload, changes, ...(summary !== undefined ? { summary } : {}) };
  return JSON.stringify(next) === JSON.stringify(payload) ? null : next;
}

/** A delivery notice sent to the job's timeline ("By phone to Jan Novák, window …") without who was told; null when unchanged. */
export function scrubbedAdviceText(text: string): string | null {
  const m = /^By (\S+) to (.*?)(, window .*)?$/.exec(text);
  if (!m || !m[2]) return null;
  return `By ${m[1]}${m[3] ?? ""}`;
}

/** The periods as the privacy notice and the Settings card word them. */
export const RETENTION_LINES: readonly string[] = [
  `Stop contacts, the delivery notice's contact and the driver's name and phone: ${CONTACTS_KEPT_MONTHS} months after the delivery, then removed from the booking, the trip and their history.`,
  `Of a job with an open delivery exception or claim they stay until it is closed, and ${CLAIM_KEPT_MONTHS} months after that.`,
  `The IP address and browser of a haulier portal login: ${PORTAL_IP_KEPT_MONTHS} months.`,
  `Updates sent to the jobs (dates, costs, stamps): ${SENT_UPDATES_KEPT_MONTHS} months after they were sent. One that failed stays until it is sent again.`,
  `Transport orders, CMR, PODs (Trucking's copy and the job's) and haulier invoices: ${DOCUMENTS_KEPT_YEARS} years, as evidence and accounting records.`,
  `A haulier sees a stop's contacts only until ${CONTACTS_SHOWN_DAYS} days after the delivery.`,
];

/**
 * The run the Settings card shows: the one recorded in trucking_retention_run, or one recorded before that table on the
 * settings row - the later of the two when both are there. Null = "Not run yet."
 */
export function lastRetentionRun<R extends { at: string }>(recorded: R | null | undefined, onSettings: R | null | undefined): R | null {
  if (!recorded) return onSettings ?? null;
  if (!onSettings) return recorded;
  return Date.parse(onSettings.at) > Date.parse(recorded.at) ? onSettings : recorded;
}
