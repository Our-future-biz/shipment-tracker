import { businessDay, businessTime } from "../../../lib/businessDate";
import type { Moment } from "./coLoadingSailing";

/** This moment in Prague: what a cut-off with an hour is judged against. */
export const rightNow = (): Moment => {
  const at = new Date();
  return { day: businessDay(at), time: businessTime(at) };
};
