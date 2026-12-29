// A Co-Loading service month by month on the web (Owl Council 2, M4): the words beside the figures.
// Pure.

import type { interfaces } from "@/lib/api/client";

/** The council's word: the view is read only from eight sailings that left. */
export const ENOUGH_SAILINGS = 8;

/** The line above the months: how many sailings have left, and whether that is enough to judge the service by. */
export function monthsWords(view: Pick<interfaces.ServiceMonths, "sailingsLeft" | "enough" | "noDate"> & Partial<Pick<interfaces.ServiceMonths, "notSailed">>): string {
  const left = view.sailingsLeft === 1 ? "1 sailing has left" : `${view.sailingsLeft} sailings have left`;
  const noDate = view.noDate > 0 ? ` ${view.noDate === 1 ? "1 of them has" : `${view.noDate} of them have`} no departure date and stand${view.noDate === 1 ? "s" : ""} in no month.` : "";
  // A box with nothing on it, never set to Departed, most likely never sailed (Test Council S2-07): left out, not a loss.
  const notSailed = view.notSailed ?? 0;
  const blank = notSailed > 0 ? ` ${notSailed === 1 ? "1 sailing" : `${notSailed} sailings`} with nothing on ${notSailed === 1 ? "it" : "them"}, never set to Departed, ${notSailed === 1 ? "is" : "are"} left out: most likely ${notSailed === 1 ? "it" : "they"} did not sail.` : "";
  if (view.enough) return `${left} so far.${noDate}${blank}`;
  return `Only ${left} so far: too few to judge the service by. Read these months once ${ENOUGH_SAILINGS} have left.${noDate}${blank}`;
}

/** Shipments whose customer was told, of those to tell: "7 of 8", "all 8", "—" with none to tell. */
export function toldWords(month: Pick<interfaces.ServiceMonths["months"][number], "told" | "toTell">): string {
  if (month.toTell === 0) return "—";
  return month.told >= month.toTell ? `all ${month.toTell}` : `${month.told} of ${month.toTell}`;
}
