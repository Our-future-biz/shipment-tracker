import type { SectionKeyChange, SentWhat } from "@/hooks/useWarehouseSection";

/** The documents the shipment's Warehouse tab marks as sent: the job section's field, and what the position calls it. */
export const SENT_MARKS = [
  { key: "vgm_sent", what: "vgm", label: "VGM" },
  { key: "survey_sent", what: "survey", label: "Survey" },
  { key: "remeasurement_sent", what: "remeasurement", label: "Remeasurement" },
] as const satisfies readonly { key: string; what: SentWhat; label: string }[];

export type SentMark = (typeof SENT_MARKS)[number];

export type SentMarkSave = { via: "position"; taskId: string; what: SentMark["what"]; note: string } | { via: "section"; change: SectionKeyChange };

/**
 * How a "Mark as sent" from the shipment's Warehouse tab is saved. A job in the warehouse records it on its
 * position, as Warehouse does: who sent it, every send kept in its history and, for the VGM, the re-weighed kg.
 * A job with no position keeps it in its own field, with who sent it (`by`) under the key the position's mark
 * has, refused if someone marked it since this page read it (`shown`, what the page shows). The server writes
 * who and when itself, from the signed-in user: only the note is taken as sent.
 */
export function sentMarkSave(positionId: string | null, mark: SentMark, note: string, shown: string | undefined, now: string, by: string): SentMarkSave {
  if (positionId) return { via: "position", taskId: positionId, what: mark.what, note };
  return { via: "section", change: { key: mark.key, value: JSON.stringify({ timestamp: now, note, by }), expected: shown ?? "" } };
}
