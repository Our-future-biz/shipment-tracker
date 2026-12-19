import { addDays, businessDay } from "../../../lib/businessDate";
import { isLate, weekdayDate } from "../../../lib/roadWork";
import type { CustomerToTell } from "../interfaces/interfaces";
import { exceptionLineText, FAILED_REASON_LABEL } from "./avizaceRules";
import type { SignalException, SignalFacts } from "./consignmentSignals";

// What the customer must hear from us, not from their consignee (Owl Council 4, K17): a late delivery, a failed one,
// damage, a shortage, a refusal. Each is told once: its key is kept with who recorded it (the consignment's
// customer_told), so a new promise that is missed too, or another exception, is asked about again. A moved promise has
// its own record (lib/consignmentRules promiseUntoldText). Pure.

/** One thing to tell, with the Prague day since when it is known. */
export interface ToTell extends CustomerToTell {
  since: string;
}

const REFUSED: readonly SignalException["failedReason"][] = ["REFUSED", "REFUSED_DAMAGED"];

const exceptionText = (e: SignalException): string =>
  e.kind === "FAILED_DELIVERY" ? (e.failedReason ? `Failed delivery: ${FAILED_REASON_LABEL[e.failedReason]}` : "Failed delivery") : exceptionLineText(e);

/** "Late, promised Mon 16.11.; Damage (2)" */
export function toTellText(tell: readonly CustomerToTell[]): string {
  const times = new Map<string, number>();
  for (const t of tell) times.set(t.text, (times.get(t.text) ?? 0) + 1);
  return [...times].map(([text, n]) => (n > 1 ? `${text} (${n})` : text)).join("; ");
}

/** What the customer was not told of yet; [] when nothing. `minutes`: of the Prague day, for a promised hour. */
export function customerToTell(c: Pick<SignalFacts, "cancelledAt" | "deliveredAt" | "promisedDate" | "promisedTime" | "exceptions" | "customerTold">, today: string, minutes: number): ToTell[] {
  if (c.cancelledAt) return [];
  const told = new Set((c.customerTold ?? []).map((t) => t.key));
  const open = (c.exceptions ?? []).filter((e) => !e.closedAt);
  const failed = open.filter((e) => e.kind === "FAILED_DELIVERY");
  const out: ToTell[] = [];
  // Who was told that the delivery failed knows that it is late.
  if (c.promisedDate && !failed.length && isLate(c.promisedDate, !!c.deliveredAt, today, c.promisedTime ?? null, minutes)) {
    const by = c.promisedTime ?? null;
    out.push({ key: `late:${c.promisedDate}${by ? `T${by}` : ""}`, text: `Late, promised ${weekdayDate(c.promisedDate)}${by ? ` by ${by}` : ""}`, since: by ? c.promisedDate : addDays(c.promisedDate, 1) });
  }
  for (const e of open) {
    // Delivered since: that it failed first is no news any more; that the goods were refused is.
    const asked = e.kind === "DAMAGE" || e.kind === "SHORTAGE" || (e.kind === "FAILED_DELIVERY" && (!c.deliveredAt || REFUSED.includes(e.failedReason)));
    if (asked && e.id) out.push({ key: `exception:${e.id}`, text: exceptionText(e), since: businessDay(new Date(e.createdAt)) });
  }
  return out.filter((t) => !told.has(t.key));
}
