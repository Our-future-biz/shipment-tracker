import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import { pushQuery } from "@/lib/urlParams";

dayjs.extend(customParseFormat);

// What the master jobs list reads from its address: ?q= (the search), ?etd=from,to and ?eta=from,to.

/**
 * The search box holds its own text only until the address has caught up with it; from then on it shows the address,
 * so whatever changes that (the menu, Back) changes the box (MJ30-0168: a pasted search came back over the emptied
 * one). `shown` is the search the page was drawn with, `address` the browser's own now, which is always the newest:
 * another text there means the typed one was replaced on its way.
 */
export const boxText = (typed: string | null, shown: string, address: string): string | null => (typed === null || typed === shown || typed !== address ? null : typed);

const realDay = (day: string | undefined): string => (day && dayjs(day, "YYYY-MM-DD", true).isValid() ? day : "");

/** The address of a master job over the list as it is: its search and filters stay, and it opens on this tab, else its first. */
export function openParams(listParams: string, id: string, tab?: string): URLSearchParams {
  const params = new URLSearchParams(listParams);
  params.set("open", id);
  // The first tab goes without a name in the address.
  if (tab && tab !== "mbl") params.set("tab", tab);
  else params.delete("tab");
  return params;
}

/** The address of the list as it was left: only the opened master job and its tab go. */
export function listParamsOf(search: string): URLSearchParams {
  const params = new URLSearchParams(search);
  params.delete("open");
  params.delete("tab");
  return params;
}

/** Opens a master job, or goes back to the list, within the page: what it holds already shows at once, from the top. */
export function goTo(params: URLSearchParams): void {
  pushQuery(window.location.pathname, params);
  window.scrollTo(0, 0);
}

/** The range of ?etd=from,to and ?eta=from,to; a part that is no real day narrows nothing (MJ30-0180: it read "Invalid Date"). */
export function dayRange(param: string): [from: string, to: string] {
  const [from, to] = param.split(",");
  return [realDay(from), realDay(to)];
}
