// A sailing's facts beside its shipments' own (Council Outlay 14, A3), in words: what "Copy to
// shipments" would write, what differs and is never written (the ports), and what a copy did. Pure,
// so it is tested without React.

import { changeWords, factShown, type FactChange } from "@/lib/sailingFacts";

export { changeWords, copyResultWords, factShown } from "@/lib/sailingFacts";

/** What the server compares a shipment with its sailing by (api lib/coLoadingSailing shipmentFactsDiff). */
export interface ShipmentFactsWords {
  changes: FactChange[];
  mismatches: { label: string; shipment: string; sailing: string }[];
  skipped: string | null;
  /** Skipped as it takes these from its master job, and still going: what differs is shown all the same. */
  fromMasterJob?: boolean;
}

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

/** The shipments a copy would change: not the ones it leaves alone. */
export const toCopyOf = <T extends ShipmentFactsWords>(facts: readonly T[]): T[] => facts.filter((f) => !f.skipped && f.changes.length > 0);

/**
 * What follows once a sailing's vessel or dates were saved and what carries them was read again (Council Outlay 19, K1):
 * `ask` - its Master Job or a shipment has them otherwise, so "The sailing moved" opens; `unread` - what could not be read,
 * so nobody knows whether it still has the old ones.
 */
export function afterSailingSaved(masterJob: Parameters<typeof afterFactsSaved>[0], shipments: { isError: boolean; data?: readonly ShipmentFactsWords[] }): { ask: boolean; unread: ("its Master Job" | "its shipments")[] } {
  const job = afterFactsSaved(masterJob);
  return {
    ask: job === "ask" || (!shipments.isError && toCopyOf(shipments.data ?? []).length > 0),
    unread: [...(job === "unread" ? (["its Master Job"] as const) : []), ...(shipments.isError ? (["its shipments"] as const) : [])],
  };
}

/** What setting a status on several shipments did (Council Outlay 19, K2): `done` for its message; `refused`, each with why. */
export const statusWords = (result: { set: number; refused: readonly { jobNumber: string; reason: string }[] }, status: string): { done: string; refused: string[] } => ({
  done: result.set === 0 ? (result.refused.length > 0 ? "No status was set." : `They have the status "${status}" already.`) : `Status "${status}" set on ${result.set === 1 ? "1 shipment" : `${result.set} shipments`}`,
  refused: result.refused.map((r) => `${r.jobNumber}: the status was not set - ${r.reason}`),
});

/** What "The sailing moved" did (Council Outlay 19, K1): `done` for its message, null when nothing was changed; `left`, what it could not do, each a sentence. */
export function movedWords(result: { copied: number; refused: readonly { jobNumber: string; reason: string }[]; masterJob?: { changed: boolean; reason?: string }; told?: number; notTold?: readonly string[] }, mczNumber: string): { done: string | null; left: string[] } {
  const many = (n: number) => (n === 1 ? "1 shipment" : `${n} shipments`);
  const done = [result.masterJob?.changed ? `${mczNumber} and its shipments changed` : "", result.copied > 0 ? `written to ${many(result.copied)}` : "", result.told ? `a line in ${result.told === 1 ? "1 chat" : `${result.told} chats`}` : ""].filter(Boolean);
  return {
    done: done.length > 0 ? done.join(" · ") : null,
    left: [
      ...(result.masterJob && !result.masterJob.changed ? [`${mczNumber} was not changed: ${result.masterJob.reason ?? "it could not be saved."}`] : []),
      ...result.refused.map((r) => `${r.jobNumber} was not changed: ${r.reason}`),
      ...(result.notTold?.length ? [`No line could be written in the chat of ${result.notTold.join(", ")}.`] : []),
    ],
  };
}
