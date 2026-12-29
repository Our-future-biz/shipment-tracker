// A sailing's facts beside its shipments' own (Council Outlay 14, A3), in words: what "Copy to
// shipments" would write, what differs and is never written (the ports), and what a copy did. Pure,
// so it is tested without React.

import { formatDate } from "@/lib/date";

/** What the server compares a shipment with its sailing by (api lib/coLoadingSailing shipmentFactsDiff). */
export interface ShipmentFactsWords {
  changes: { field: string; label: string; old: string; next: string }[];
  mismatches: { label: string; shipment: string; sailing: string }[];
  skipped: string | null;
  /** Skipped as it takes these from its master job, and still going: what differs is shown all the same. */
  fromMasterJob?: boolean;
}

/** A copied value as it is shown: a date in the app's way, a text as it is, a dash for nothing. */
export const factShown = (field: string, value: string): string => (!value ? "—" : field === "estimatedDeparture" || field === "closingDate" ? formatDate(value) || value : value);

/** What the sailing has otherwise, in words: "Vessel: MSC Old, the sailing's is MSC Anna", dates in the app's way. */
export const changeWords = (changes: ShipmentFactsWords["changes"]): string[] =>
  changes.map((c) => `${c.label}: ${c.old ? factShown(c.field, c.old) : "empty"}, the sailing's is ${factShown(c.field, c.next)}`);

/** The hour of the cargo closing goes with its day: what "Change them" clears besides on the Master Job, in words; null when there is no hour, or its day stays. */
export function closingHourCleared(changes: ShipmentFactsWords["changes"], closingTime: string | null | undefined): string | null {
  const day = changes.find((c) => c.field === "closingDate");
  if (!day || !closingTime?.trim()) return null;
  return `The cargo closing hour, ${closingTime.trim()}, will be cleared on the Master Job and its shipments: it belonged to the old day${day.old ? `, ${factShown("closingDate", day.old)}` : ""}. Type the new hour on the Master Job once you know it.`;
}

/** How a sailing's Master Job differs from it, for its card: the ports, the HUB and the ATD (only shown), then what may be written onto it. */
export const masterJobDiffers = (masterJob: { changes?: ShipmentFactsWords["changes"]; mismatches?: { label: string; masterJob: string; sailing: string }[] }): string[] => [
  ...(masterJob.mismatches ?? []).map((m) => `${m.label}: ${m.masterJob}, the sailing's is ${m.sailing}`),
  ...changeWords(masterJob.changes ?? []),
];

/**
 * What follows once a sailing's vessel or dates were saved and its Master Job was read again: "ask" to change it too where
 * it differs now; "unread" - that read failed, so what is held is from before the save and says nothing; null when there
 * is nothing to ask, or the sailing had no Master Job.
 */
export function afterFactsSaved(read: { isError: boolean; data?: { masterJob?: { changes?: readonly unknown[] } | null } | null }): "ask" | "unread" | null {
  if (read.isError) return read.data && !read.data.masterJob ? null : "unread";
  return read.data?.masterJob?.changes?.length ? "ask" : null;
}

/** The ticked shipments that can still be put on a Master Job: one that went into another meanwhile, or off the sailing, counts no more. */
export const stillFree = (ticked: readonly string[], shipments: readonly { shipmentId: string; place: string }[]): string[] =>
  ticked.filter((id) => shipments.some((s) => s.shipmentId === id && s.place === "none"));

/** The picked shipments that hold another vessel than the sailing's: a new Master Job would start with it, or write over it. */
export const otherVessels = (facts: readonly (ShipmentFactsWords & { shipmentId: string; jobNumber: string })[], picked: readonly string[]): string[] =>
  facts.flatMap((f) => {
    const vessel = picked.includes(f.shipmentId) ? f.changes.find((c) => c.field === "vessel" && c.old) : undefined;
    return vessel ? [`${f.jobNumber} (${vessel.old})`] : [];
  });

/**
 * How a shipment differs from its sailing, for the "differs" mark: a port (never copied), then - for
 * a shipment the copy does not leave alone, or one that takes them from its master job - each field
 * the sailing has otherwise, dates in the app's way.
 * "" when it agrees.
 */
export function differsWords(f: ShipmentFactsWords): string {
  const ports = f.mismatches.map((m) => `${m.label}: ${m.shipment}, the sailing's is ${m.sailing}`);
  const changes = f.skipped && !f.fromMasterJob ? [] : changeWords(f.changes);
  return [...ports, ...changes].join(" · ");
}

/** What a copy did, in a sentence: "Copied to 3 shipments. 1 not changed: CZLCL… (why)". */
export function copyResultWords(result: { copied: number; refused: { jobNumber: string; reason: string }[] }): string {
  const copied = result.copied === 0 ? "Nothing was copied." : `Copied to ${result.copied === 1 ? "1 shipment" : `${result.copied} shipments`}.`;
  if (result.refused.length === 0) return copied;
  return `${copied} ${result.refused.length} not changed: ${result.refused.map((r) => `${r.jobNumber} (${r.reason})`).join("; ")}`;
}
