// The rest of a shipment loaded in part (Council Outlay 19, W4): 6 of its 10 colli went in, and the other 4 are an open item
// of the sailing until somebody says where they went. Words beside the box: its weight, volume and money stay whole. Pure.

import type { RestOfShipment } from "../interfaces/interfaces";

/** Where the rest went: on another sailing of ours, sent another way, or it is not coming. */
export const REST_DECISIONS = ["sailing", "other_way", "not_coming"] as const;
type RestDecision = (typeof REST_DECISIONS)[number];
export const isRestDecision = (d: unknown): d is RestDecision => REST_DECISIONS.includes(d as RestDecision);
export const REST_NOTE_MAX = 300;

/** A link as the rest of its shipment is read from it. */
export interface RestLink {
  loadState?: string | null;
  loadedColli?: number | null;
  restDecision?: string | null;
  restNote?: string | null;
  restByName?: string | null;
  restAt?: Date | null;
  restSailingId?: string | null;
  /** The sailing named, as it is called now; null or left out when it is no longer there - removed or cancelled. */
  restSailing?: string | null;
}

/** The rest of this shipment, or null: it was not loaded in part, or it has no more colli than were loaded. `colli`: what it has now. */
export function restOf(l: RestLink, colli: number): RestOfShipment | null {
  if (l.loadState !== "loaded" || !l.loadedColli || colli <= l.loadedColli) return null;
  const left = colli - l.loadedColli;
  const gone = l.restDecision === "sailing" && !l.restSailing;
  if (!isRestDecision(l.restDecision) || gone) return { colli: left, decision: null, ...(gone ? { sailingGone: true as const } : {}), note: "", byName: "", at: null };
  return {
    colli: left,
    decision: l.restDecision,
    ...(l.restDecision === "sailing" ? { sailing: { id: l.restSailingId!, name: l.restSailing! } } : {}),
    note: l.restNote ?? "",
    byName: l.restByName ?? "",
    at: l.restAt ? l.restAt.toISOString() : null,
  };
}

/** Why this cannot be kept as where the rest went, or null. "" takes the word back. */
export function restProblem(decision: string, toSailingId: string | undefined, note: string): string | null {
  if (note.length > REST_NOTE_MAX) return `Keep the note to ${REST_NOTE_MAX} characters.`;
  if (decision === "") return null;
  if (!isRestDecision(decision)) return "Say where the rest went: on another sailing, sent another way, or not coming.";
  if (decision === "sailing" && !toSailingId) return "Pick the sailing the rest goes on.";
  if (decision === "other_way" && !note) return "Say in a few words how the rest was sent.";
  return null;
}

/** How many colli of a box's shipments stayed behind with nobody having said where they went: an open item of the sailing. */
export const restsOpenIn = (rows: readonly { counted: boolean; rest?: RestOfShipment }[]): number => rows.reduce((n, r) => (r.counted && r.rest?.decision === null ? n + r.rest.colli : n), 0);

const colliWords = (n: number) => `${n} colli`;

/** What was said of the rest, for the sailing's history: "4 colli of CZ00000053 go on WEEK 52". */
export function restWords(job: string, colli: number, decision: string, sailing: string, note: string): string {
  const what = `${colliWords(colli)} of ${job || "a shipment"}`;
  const said = decision === "sailing" ? `${what} left here ${colli === 1 ? "goes" : "go"} on ${sailing}` : decision === "other_way" ? `${what} left here sent another way` : decision === "not_coming" ? `${what} left here not coming` : `${what} left here: open again`;
  return note ? `${said}: ${note}` : said;
}
