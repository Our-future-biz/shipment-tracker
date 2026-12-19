import type { ConsignmentDetail } from "@/hooks/useTruckingConsignments";
import type { DeliveryException, ExceptionNextStep } from "@/hooks/useTruckingControl";
import { formatDate } from "@/lib/date";

// What next after a failed delivery (Owl Council 4, step 8): redeliver on a day, back to the sender, or store the goods
// at our warehouse. The server holds the same rules (apps/api trucking/services/exception.service setNextStep).

export type NextStepKind = ExceptionNextStep["step"];

export const NEXT_STEP_LABELS: Record<NextStepKind, string> = {
  REDELIVER: "Deliver again on a day",
  RETURN: "Back to the sender",
  STORE: "Store at our warehouse",
};
export const NEXT_STEP_OPTIONS = (Object.keys(NEXT_STEP_LABELS) as NextStepKind[]).map((value) => ({ value, label: NEXT_STEP_LABELS[value] }));

/** Whether it is asked at all: a failed delivery not closed, the goods not delivered. */
export const asksNextStep = (e: Pick<DeliveryException, "kind" | "closedAt">, c: Pick<ConsignmentDetail, "status" | "stamps">): boolean =>
  e.kind === "FAILED_DELIVERY" && !e.closedAt && c.status !== "CANCELLED" && !c.stamps.delivered;

/** Whether the promised day moves with the redelivery: a later day than a promise that holds. */
export const redeliveryMovesPromise = (c: Pick<ConsignmentDetail, "scope" | "serviceLevel" | "promisedFinal" | "promisedDate">, day: string | null): boolean =>
  !!day && !!c.promisedDate && day > c.promisedDate && (c.scope === "FTL" || c.promisedFinal || c.serviceLevel === "EXP_FIXED");

/** What the choice does, and what it does not. */
export function nextStepHint(step: NextStepKind, c: Pick<ConsignmentDetail, "scope" | "returned">): string {
  if (step === "REDELIVER") return "A later day moves the promised day too, and Needs attention then asks to tell the customer. Agree the day with the haulier yourself.";
  if (step === "STORE") return "This is a note only: tell the haulier and the Warehouse where the goods are to be unloaded.";
  if (c.scope === "LTL") return "This is a note only: order the truck back yourself, Trucking plans no return run.";
  return c.returned ? "The return is recorded already; this notes it on the failed delivery." : "The pick-up place becomes the delivery stop, and an order already sent is to be sent again. A manager then records the charges on the trip.";
}

/** Why it cannot be saved yet, or null. */
export function nextStepProblem(step: NextStepKind | null, day: string | null, note: string): string | null {
  if (!step) return "Choose what happens next";
  if (step === "REDELIVER" && !day) return "Give the day";
  if (step === "RETURN" && note.trim().length < 3) return "Say why the goods go back";
  return null;
}

/** "Deliver again on 23.11.2026 — consignee asked"; its day passed: "…, which did not happen". */
export function nextStepText(n: NonNullable<DeliveryException["nextStep"]>, today: string, asked: boolean): string {
  const what = n.step === "REDELIVER" ? `Deliver again on ${formatDate(n.day)}` : NEXT_STEP_LABELS[n.step];
  return `${what}${asked && n.day && n.day < today ? ", which did not happen" : ""}${n.note ? ` — ${n.note}` : ""}`;
}
