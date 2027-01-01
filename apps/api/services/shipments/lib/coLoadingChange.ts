// The history of a Co-Loading service and of the company's Co-Loading settings (owner's decision, 29 Dec
// 2026): what changed, from what to what, by whom and when. Which values changed is worked out here for the
// repositories, and what was kept is put in words for the screen. Pure.

import { dueChangeWords } from "./coLoadingChecklistDue";

/** The closed sets as the web shows them. */
const FREQUENCY: Readonly<Record<string, string>> = { weekly: "Weekly", bi_weekly: "Bi-weekly", ad_hoc: "Ad hoc" };
const DIRECTION: Readonly<Record<string, string>> = { import: "Import", export: "Export" };
const MODE: Readonly<Record<string, string>> = { sea_lcl: "Sea LCL", sea_fcl: "Sea FCL", air: "Air", rail: "Rail", road: "Road" };

/** One change to keep: the values as text, "" for none. */
export interface KeptChange {
  kind: string;
  oldValue: string;
  newValue: string;
}

/** Who made a change, as named then. */
export interface ChangedBy {
  id: string | null;
  name: string;
}

const asText = (v: unknown): string => (v === null || v === undefined ? "" : Array.isArray(v) ? v.join("\n") : String(v));

/** The changes of these fields (field → kind) between what is stored and what is written; none for a field that stays. */
export function changesBetween<T extends object>(now: T, next: Partial<T>, kinds: Partial<Record<keyof T, string>>): KeptChange[] {
  return (Object.keys(kinds) as (keyof T)[]).flatMap((field) => {
    if (!(field in next)) return [];
    const [oldValue, newValue] = [asText(now[field]), asText(next[field])];
    return oldValue === newValue ? [] : [{ kind: kinds[field]!, oldValue, newValue }];
  });
}

/** The fields of "Edit service" and the kind each is kept under. */
export const SERVICE_KINDS = { name: "name", serviceName: "service_name", frequency: "frequency", direction: "direction", mode: "mode", origin: "origin", destination: "destination", note: "note" } as const;
/** The handling agent, kept as its company was called then. */
export const HANDLING_AGENT_KIND = "handling_agent";
/** Who hears of the handling agent, by their names then. */
export const COORDINATORS_KIND = "coordinators";
/** Whether the agent of an export service sees the whole box by name. */
export const AGENT_MANIFEST_KIND = "agent_manifest";
/** The kinds only managers read: a service's money. */
export const MONEY_KIND = "money";

const day = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : d);
const kg = (v: string) => (v ? `${Number(v).toLocaleString("en-US")} kg` : "none");
const days = (v: string) => (v ? `${v} ${v === "1" ? "day" : "days"}` : "none");
const named = (labels: Readonly<Record<string, string>>) => (v: string) => labels[v] ?? (v || "none");
const plain = (v: string) => v || "none";

/** The kinds said as "Label: old → new", each with how its value reads. */
const VALUES: Record<string, [label: string, read: (v: string) => string]> = {
  name: ["Name", plain],
  service_name: ["Service Name", plain],
  frequency: ["Frequency", named(FREQUENCY)],
  direction: ["Direction", named(DIRECTION)],
  mode: ["Mode", named(MODE)],
  origin: ["Origin", plain],
  destination: ["Destination", plain],
  inland_weight: ["Inland weight", kg],
  transit_days: ["Days at sea", days],
  hub_days: ["Days to the hub", days],
  deliver_to: ["Deliver cargo to", (v) => v.replace(/\s*\n\s*/g, ", ") || "none"],
  [HANDLING_AGENT_KIND]: ["Handling agent", plain],
  [COORDINATORS_KIND]: ["Coordinators", plain],
  [AGENT_MANIFEST_KIND]: ["The agent sees the whole box", (v) => (v === "true" ? "yes" : "no")],
  planning_pct: ["Planning share", (v) => `${v}%`],
  screening_days: ["A clear screening counts for", days],
  waiting_from: ["Waiting lists count from", (v) => (v ? day(v) : "every shipment")],
};

/** A checklist's change in words: the steps added and taken off, or that only their order changed. */
function checklistWords(which: string, oldValue: string, newValue: string): string {
  const [was, now] = [oldValue, newValue].map((v) => v.split("\n").filter(Boolean));
  const added = now!.filter((s) => !was!.includes(s));
  const taken = was!.filter((s) => !now!.includes(s));
  const parts = [added.length > 0 ? `added ${added.join(", ")}` : "", taken.length > 0 ? `took off ${taken.join(", ")}` : ""].filter(Boolean);
  return `Checklist for ${which} sailings: ${parts.join("; ") || "the order changed"}`;
}

/** A kept change in words. */
export function changeText({ kind, oldValue, newValue }: KeptChange): string {
  if (kind === "closed") return "Service closed";
  if (kind === "reopened") return "Service reopened";
  if (kind === "sailing_removed") return `Sailing removed: ${oldValue}`;
  if (kind === "sailing_cancelled") return `Sailing cancelled: ${oldValue}. ${newValue}`;
  if (kind === MONEY_KIND) return "Money settings changed";
  if (kind === "note") return newValue ? (oldValue ? "Note changed" : "Note written") : "Note cleared";
  if (kind === "checklist_import") return checklistWords("import", oldValue, newValue);
  if (kind === "checklist_export") return checklistWords("export", oldValue, newValue);
  if (kind === "checklist_import_due") return dueChangeWords("import", oldValue, newValue);
  if (kind === "checklist_export_due") return dueChangeWords("export", oldValue, newValue);
  const value = VALUES[kind];
  return value ? `${value[0]}: ${value[1](oldValue)} → ${value[1](newValue)}` : kind;
}

/** A removed sailing as the history names it: "WEEK 53, departure 01.01.2027, Departed" - the stage only when it was past Open. */
export const removedSailingWords = (s: { vessel: string; voyage: string; departureDate: string | null; stage: string }, stageLabel: string): string =>
  [[s.vessel, s.voyage].filter(Boolean).join(" "), s.departureDate ? `departure ${day(s.departureDate)}` : "", s.stage === "open" ? "" : stageLabel].filter(Boolean).join(", ");
