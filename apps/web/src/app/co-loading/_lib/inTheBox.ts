// The filters over a sailing's linked shipments (Council Outlay 19, K8) and what its tabs and the row of its three cards say
// (K11). Pure, so it is tested without React.

import type { interfaces } from "@/lib/api/client";
import { isAboard, type BoxUtilization } from "./boxUtilization";
import { exportMrnOf, exportMrnWords } from "./customs";
import { LOAD_STATE_LABEL, LOAD_STATES, loadStateOf } from "./loadState";
import { masterJobDiffers } from "./shipmentFacts";
import { screeningView } from "./screening";

type Row = BoxUtilization["rows"][number];

/** What the shipments can be narrowed to, as the address keeps it (?in=). "missing": not in the hub yet (K6). */
const INSIDE = [...LOAD_STATES, "missing", "dangerous", "no_mrn"] as const;
export type Inside = (typeof INSIDE)[number];
export const insideOf = (asked: string | null): Inside | null => INSIDE.find((i) => i === asked) ?? null;

const LABEL: Record<Inside, string> = { ...LOAD_STATE_LABEL, missing: "Not in the hub", dangerous: "Dangerous", no_mrn: "Without export MRN" };

/** Whether a shipment is one of these; `row` is what the box holds of it. A cancelled one is under All only: it is in no box. */
export function isInside(row: Row | undefined, inside: Inside | null): boolean {
  if (inside === null) return true;
  if (!row?.counted) return false;
  if (inside === "missing") return !!row.notInHub;
  if (inside === "dangerous") return isAboard(row) && !!row.dangerous;
  if (inside === "no_mrn") return isAboard(row) && row.exportMrn === "missing";
  return loadStateOf(row) === inside;
}

/**
 * The filters with their counts, "All" first. "Not in the hub" stands there only while it says more than Booked does - our warehouse
 * has some of it - or while it is picked; "4 of 12 without export MRN" while there are such (C5).
 */
export function insideTabs(rows: readonly Row[], picked: Inside | null): { key: Inside | "all"; label: string }[] {
  const n = (i: Inside) => rows.filter((r) => isInside(r, i)).length;
  const shown = INSIDE.filter((i) => i !== "no_mrn" || picked === i || n(i) > 0).filter((i) => i !== "missing" || picked === "missing" || (n("missing") > 0 && n("missing") !== n("booked")));
  return [{ key: "all", label: `All ${rows.length}` }, ...shown.map((i) => ({ key: i, label: (i === "no_mrn" && exportMrnWords(exportMrnOf(rows))) || `${LABEL[i]} ${n(i)}` }))];
}

/** Whether a shipment is what was typed in the search: in its number, its customer, shipper or consignee. */
export const isSearched = (s: { jobNumber: string; customer?: string | null; shipper?: string | null; consignee?: string | null }, query: string): boolean => {
  const q = query.trim().toLowerCase();
  return !q || [s.jobNumber, s.customer, s.shipper, s.consignee].some((v) => (v ?? "").toLowerCase().includes(q));
};

/** "4/7"; "" while the checklist is not known or has no steps. */
export const checklistCount = (checklist: { done: number; of: number } | null | undefined): string => (checklist && checklist.of > 0 ? `${checklist.done}/${checklist.of}` : "");

/** A tab's name with what is inside: "Linked shipments (12)", "Checklist and history (4/7)". */
export function tabLabel(tab: { key: string; label: string }, inside: { shipments: number | null; checklist: { done: number; of: number } | null | undefined }): string {
  const count = tab.key === "shipments" ? (inside.shipments ?? "") : tab.key === "log" ? checklistCount(inside.checklist) : "";
  return count === "" ? tab.label : `${tab.label} (${count})`;
}

/** One card of the row over the linked shipments, folded: what it is, and in a few words how it stands. */
export interface CardGlance {
  text: string;
  tone: "red" | "amber" | "green" | "slate";
}
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
const UNREAD: CardGlance = { text: "Could not be read", tone: "amber" };

/** The Master Job's: its number, and what about it wants a look first. null while it is being read. */
export function masterJobGlance(data: interfaces.SailingMasterJob | null | undefined, failed: boolean): CardGlance | null {
  if (!data) return failed ? UNREAD : null;
  const { masterJob, shipments } = data;
  if (!masterJob) return { text: "None yet", tone: "slate" };
  const off = shipments.filter((s) => s.place === "other" || (s.place === "none" && !s.shortShipped)).length;
  const marks = [masterJobDiffers(masterJob).length > 0 && "differs from the sailing", off > 0 && `${many(off, "shipment", "shipments")} not on it`].filter(Boolean);
  return marks.length > 0 ? { text: `${masterJob.mczNumber}: ${marks.join(", ")}`, tone: "amber" } : { text: masterJob.mczNumber, tone: "green" };
}

/** The handling agent's word on the box. null while it is being read, and on a sailing that has no such card. */
export function agentBoxGlance(data: { shown: boolean; details?: unknown; lacking?: string | null; mczNumber?: string | null; changes: readonly unknown[]; corrections: readonly unknown[] } | null | undefined, failed: boolean): CardGlance | null {
  if (!data) return failed ? UNREAD : null;
  if (!data.shown) return null;
  if (data.corrections.length > 0) return { text: `${many(data.corrections.length, "correction", "corrections")} to answer`, tone: "amber" };
  if (data.lacking) return { text: `Needed before Departed: ${data.lacking}`, tone: "amber" };
  if (!data.details) return { text: "Nothing given yet", tone: "slate" };
  return data.mczNumber && data.changes.length > 0 ? { text: `${data.mczNumber} differs`, tone: "amber" } : { text: "Given", tone: "green" };
}

/** The parties' sanctions screening. null while it is being read, and for a box with no party. A match says so whatever else is not known. */
export function screeningGlance(screening: interfaces.SailingScreening | null, failed: boolean, loading: boolean): CardGlance | null {
  if (loading) return null;
  const hits = screening?.hits ?? 0;
  if (hits > 0) return { text: `${hits} matched`, tone: "red" };
  if (!screening || screeningView(screening, failed) === "unread") return UNREAD;
  if (screening.parties.length === 0) return null;
  return screening.unscreened > 0 ? { text: `${screening.unscreened} not screened`, tone: "amber" } : { text: "All screened", tone: "green" };
}
