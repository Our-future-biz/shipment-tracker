import type { JobMode } from "@/lib/jobMode";
import type { interfaces } from "@/lib/api/client";
import { COLUMN_MAP } from "@/lib/columnConfig";
import { businessDateTime, formatDate } from "@/lib/date";
import { loadTypeLabel } from "@/lib/enums";
import { freightKindOf } from "@/lib/freightKind";
import { isPersonField } from "@/lib/personFields";
import { handOverValue, personShown, type PeopleNames } from "@/lib/personNames";
import { masterJobFieldLabel } from "./fieldLabels";
import { kgFromTons } from "./mblWeight";

// A master job's history as its tab shows it (Council Outlay 17, S4). Pure, so it is tested without React.

type Entry = interfaces.MasterJobHistoryEntry;

/** The lines that are no field, by the server's keys (shipments lib/masterJobHistory); the subject follows the words. */
const EVENTS: Readonly<Record<string, string>> = {
  created: "Master job created",
  deleted: "Master job deleted",
  shipmentOn: "Shipment linked:",
  shipmentOff: "Shipment taken off:",
  shipmentDeleted: "Shipment deleted:",
  container: "Container",
  containerPlan: "Container plan:",
  note: "Hand-over note",
  cost: "Cost line",
  split: "Split processed",
  freeTime: "Free time",
  schedule: "New schedule",
  filing: "Carrier filing",
  handOver: "Handed over by a manager",
};

/** The milestones of a container, by their kinds: a rail container is unloaded, a sea one discharged. */
const MILESTONES: Readonly<Record<string, string>> = { discharged: "Discharged", terminal_out: "Left the terminal", hub_arrived: "Arrived at HUB", empty_returned: "Empty returned" };

/** A closing's or deadline's hour is kept beside its day. */
const TIME_OF: Readonly<Record<string, string>> = {
  closingTime: "closingDate",
  vgmClosingTime: "vgmClosing",
  siClosingTime: "siClosing",
  amsDeadlineTime: "amsDeadline",
  isfDeadlineTime: "isfDeadline",
};

export function historyLabel({ field, subject }: Pick<Entry, "field" | "subject">, names: JobMode): string {
  const event = EVENTS[field] ?? (field === "discharged" && freightKindOf(names.tradeDirection, names.freightMode) === "rail" ? "Unloaded" : MILESTONES[field]);
  if (event) return [event, subject].filter(Boolean).join(" ");
  if (TIME_OF[field]) return `${masterJobFieldLabel(TIME_OF[field], names)}, time`;
  // Kept in tons, shown in kg, as on the page.
  return masterJobFieldLabel(field === "totalWeightTons" ? "totalWeightKg" : field, names);
}

export function historyValue(field: string, value: string | null, names: JobMode, people: PeopleNames): string {
  const v = value ?? "";
  if (isPersonField(field)) return personShown(v, people).text;
  if (field === "loadType") return loadTypeLabel(v, names.freightMode);
  if (field === "totalWeightTons") return kgFromTons(v);
  if (field === "freeTime") return v.replace(/\d{4}-\d{2}-\d{2}/g, formatDate);
  if (field === "handOver") return handOverValue(v, people);
  // A reference typed as "2027-01-15" is no day.
  const isDay = COLUMN_MAP.get(field)?.type === "date" || field in MILESTONES;
  return isDay && /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDate(v) : v;
}

export interface HistoryRow {
  id: string;
  label: string;
  from: string;
  to: string;
  cut: boolean;
  who: string;
  email: string;
  /** Prague time. */
  when: string;
}

export const historyRows = (pages: readonly Pick<interfaces.MasterJobHistoryPage, "entries">[], names: JobMode, people: PeopleNames): HistoryRow[] =>
  pages.flatMap(({ entries }) =>
    entries.map((e) => ({
      id: e.id,
      label: historyLabel(e, names),
      from: historyValue(e.field, e.oldValue, names, people),
      to: historyValue(e.field, e.newValue, names, people),
      cut: e.cut,
      who: e.userName || e.userEmail || "The name could not be read",
      email: e.userName ? e.userEmail : "",
      when: businessDateTime(e.changedAt),
    })),
  );
