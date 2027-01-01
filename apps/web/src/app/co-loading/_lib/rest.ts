// The rest of a shipment loaded in part (Council Outlay 19, W4): 6 of its 10 colli went in, and where the other 4 went is an
// open item of the sailing until somebody says it. Words only: weight, volume and money stay whole. Pure.

import type { interfaces } from "@/lib/api/client";

type Rest = interfaces.RestOfShipment;
export type RestDecision = NonNullable<Rest["decision"]>;
export const REST_NOTE_MAX = 300;

export const REST_CHOICES: readonly { value: RestDecision; label: string }[] = [
  { value: "sailing", label: "On another sailing" },
  { value: "other_way", label: "Sent another way" },
  { value: "not_coming", label: "Not coming" },
];

const colli = (n: number) => `${n.toLocaleString("en-US")} colli`;

/** The rest beside the shipment's mark: "4 colli left: where did they go?", "4 colli on WEEK 52". */
export function restLine(rest: Rest): { open: boolean; text: string } {
  const open = rest.decision === null;
  if (open) return { open, text: rest.sailingGone ? `${colli(rest.colli)} left: their sailing is gone, say again` : `${colli(rest.colli)} left: where did they go?` };
  const said = rest.decision === "sailing" ? `${colli(rest.colli)} on ${rest.sailing?.name ?? "another sailing"}` : rest.decision === "other_way" ? `${colli(rest.colli)} sent another way` : `${colli(rest.colli)} not coming`;
  return { open, text: rest.note ? `${said}: ${rest.note}` : said };
}

/** What keeps the dialog from being saved, in the server's words (api lib/coLoadingRest restProblem), or null. */
export function restMissing(said: { decision: RestDecision | null; to: string | null; note: string }): string | null {
  if (said.decision === null) return "Say where the rest went.";
  if (said.decision === "sailing" && !said.to) return "Pick the sailing the rest goes on.";
  if (said.decision === "other_way" && !said.note.trim()) return "Say in a few words how the rest was sent.";
  return null;
}

/** The rests of other sailings said to come on this one: "4 colli of CZ00000053 from WEEK 51". */
export const restComingWords = (r: interfaces.RestComing): string => `${colli(r.colli)} of ${r.jobNumber || "a shipment with no number yet"} from ${r.from}`;
