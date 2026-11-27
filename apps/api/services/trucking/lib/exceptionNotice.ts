// What an exception recorded on a consignment tells its job (Owl Council 3, S5): a damage, a shortage or a failed
// delivery stayed in Trucking and the job's people never learned of it - the claim periods to carriers are short.
// Each exception goes to the job's chat, tagging its people (their bell); a damage or a shortage (and goods refused
// as damaged) also opens a cargo claim on the job, or is added to its open one. Pure.

import type { TruckingExceptionRecord } from "../schemas/avizace.schema";
import type { FailedReason } from "../interfaces/avizace.interfaces";
import type { ExceptionNoticePayload } from "./outboxPayload";
import { exceptionLineText } from "./avizaceRules";

export const FAILED_REASON_WORDS: Record<FailedReason, string> = {
  CLOSED: "closed",
  ABSENT: "nobody there",
  REFUSED: "refused",
  WRONG_ADDRESS: "wrong address",
  REFUSED_DAMAGED: "refused as damaged",
  NO_AVIZACE: "no delivery notice",
  OTHER: "other reason",
};

/** The notice of an exception just recorded on consignment `consignmentRef`. */
export function exceptionNoticeOf(
  e: Pick<TruckingExceptionRecord, "id" | "kind" | "failedReason" | "waitingMinutes" | "description" | "pieces">,
  consignmentRef: string,
): ExceptionNoticePayload {
  const label = `${exceptionLineText(e)}${e.failedReason ? ` (${FAILED_REASON_WORDS[e.failedReason]})` : ""}`;
  // "Other" is named by its description: it is not said twice.
  const note = e.kind === "OTHER" ? "" : (e.description ?? "").trim().slice(0, 2000);
  return { exceptionId: e.id, kind: e.kind, failedReason: e.failedReason ?? null, label: label.slice(0, 300), consignmentRef, pieces: e.pieces ?? null, note };
}
