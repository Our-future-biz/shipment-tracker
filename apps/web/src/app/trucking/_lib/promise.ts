import type { interfaces } from "@/lib/api/client";

// Who asked for a move of the promised day (Test Council S9-Q1). On-time is measured against the first promise;
// a move the customer asked for, or a booking mistake put right the same day, makes a new first promise.

export type PromiseCause = interfaces.PromiseCause;

export const PROMISE_CAUSE_LABEL: Record<PromiseCause, string> = {
  CUSTOMER: "The customer asked",
  US: "Us",
  HAULIER: "The haulier asked",
  CORRECTION: "A booking mistake put right",
};

export const PROMISE_CAUSE_OPTIONS = (Object.keys(PROMISE_CAUSE_LABEL) as PromiseCause[]).map((value) => ({ value, label: PROMISE_CAUSE_LABEL[value] }));

/**
 * Whether a promised or redelivery day (YYYY-MM-DD) may be picked: today or later on the company's calendar, which is
 * Prague's wherever the browser sits (`today`: businessToday()). The server refuses an earlier one by the same day.
 */
export const dayNotPast = (day: string, today: string): boolean => day >= today;

/** What the choice does to the on-time figures, said under the choice. */
export const PROMISE_CAUSE_HINT: Record<PromiseCause, string> = {
  CUSTOMER: "The new day becomes the promise on-time is measured against: the customer's own move is not our lateness.",
  US: "The first promise stays: a delivery after it counts as late.",
  HAULIER: "The first promise stays, and the haulier's pick-up is still measured by the day first ordered.",
  CORRECTION: "Put right on the day it was booked, the new day becomes the promise on-time is measured against; on a later day the first promise stays.",
};

/** "the customer asked · new first promise" for a move in the list; "" for one with no cause kept. */
export function promiseCauseText(m: Pick<interfaces.PromiseChange, "cause" | "resetsFirst">): string {
  if (!m.cause) return "";
  return `${PROMISE_CAUSE_LABEL[m.cause].toLowerCase()}${m.resetsFirst ? " · new first promise" : ""}`;
}
