// A save of a service or of the company's Co-Loading settings carries what the dialog showed when it
// opened (`expected`); one over a colleague's change since then is refused, as the hand-over note, the
// box costs and Edit sailing refuse it. What differs is judged here; the repositories ask it under the
// row's lock, so of two saves at one moment the second sees the first. Pure.

import { boxCostsChangedBy, type BoxCostLineInput } from "./coLoadingBoxCosts";
import type { CoLoadingServiceInput } from "./coLoadingService";

/** Somebody changed it since the dialog read it: nothing was written. `by`: who, "" when not recorded. */
export class ChangedMeanwhile extends Error {
  constructor(readonly by = "") {
    super("changed meanwhile");
  }
}

/** The refusal in words; `what` with its verb: "The transit days were". The dialog reads it again and shows what is stored now. */
export const changedMeanwhileWords = (what: string, by = ""): string =>
  `${what} changed meanwhile${by ? ` by ${by}` : ""}. Nothing was saved: the dialog now shows what is stored, with your changes kept - check them and save again.`;

type ServiceForm = Required<CoLoadingServiceInput>;
const SERVICE_FIELDS = ["name", "serviceName", "frequency", "direction", "mode", "origin", "destination", "note"] as const;

/** Whether the service is another one than "Edit service" showed. */
export const serviceDiffers = (now: ServiceForm, expected: CoLoadingServiceInput): boolean => SERVICE_FIELDS.some((f) => now[f] !== (expected[f] ?? ""));

export interface TransitShown {
  transitDays: number | null;
  hubDays: number | null;
}
export const transitDiffers = (now: TransitShown, expected: TransitShown): boolean => now.transitDays !== expected.transitDays || now.hubDays !== expected.hubDays;

export interface MoneyShown {
  defaultBoxCosts: BoxCostLineInput[] | null;
  minEarningPerWm: number | null;
}
/** Whether the service's money settings are others than Money settings showed. No default costs, and three with no amount, are the same. */
export const moneyDiffers = (now: { defaultBoxCosts?: BoxCostLineInput[] | null; minEarningPerWm?: string | null }, expected: MoneyShown): boolean =>
  boxCostsChangedBy(now.defaultBoxCosts ?? [], expected.defaultBoxCosts ?? []) !== null || (now.minEarningPerWm == null ? null : Number(now.minEarningPerWm)) !== expected.minEarningPerWm;

/** Whether a checklist is another one than the settings showed: another step, or another order. */
export const stepsDiffer = (now: readonly string[], expected: readonly string[]): boolean => now.length !== expected.length || now.some((step, i) => step !== expected[i]);
