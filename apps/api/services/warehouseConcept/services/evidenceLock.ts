// Evidence of cargo that has left (Owl Council 2, C6): photos, a survey pass, a container's number
// and seal could be changed afterwards with no trace - a photo removed with no name kept, a survey
// saved over the earlier pass after the release. Once the cargo is released, changing them is a
// manager's act with a reason, and every change leaves a History line. Pure.

export const EVIDENCE_REASON_MIN = 5;
/** History kinds of these changes (the web's History tab files them under "Record & details"). */
export const FILE_REMOVED_EVENT = "fileRemoved";
export const SURVEY_REPLACED_EVENT = "surveyReplaced";

/** The record's evidence is locked: its cargo was released, or left stuffed in a container. */
export const evidenceLocked = (m: { impRelease?: Date | string | null; leftAt?: Date | string | null }): boolean => !!m.impRelease || !!m.leftAt;

/** Why this person cannot change `what` (e.g. "This photo") now, or null. */
export function evidenceLockRefusal(what: string, c: { locked: boolean; isManager: boolean; reason: string | null | undefined }): { denied: string } | { refused: string } | null {
  if (!c.locked) return null;
  if (!c.isManager) return { denied: `${what} is evidence of cargo that has left — only a manager changes it now, with a reason` };
  if ((c.reason ?? "").trim().length < EVIDENCE_REASON_MIN) {
    return { refused: `${what} is evidence of cargo that has left — give a reason for changing it (at least ${EVIDENCE_REASON_MIN} characters)` };
  }
  return null;
}
