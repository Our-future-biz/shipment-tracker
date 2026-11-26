import type { PodCheck, PodCheckInput } from "@/hooks/useTruckingConsignments";
import { businessDateTime } from "@/lib/date";

// Our team's check of a POD (Owl Council 3, R9 · C2): a person looks at it and says how it came back
// - clean, or with remarks (damage, shortage, other), which open a delivery exception. Billing and
// the haulier's payment wait for it. The server checks the same (consignmentRules cleanPodCheck).
// Tested in podCheck.test.ts.

export type PodCondition = PodCheckInput["condition"];
export type PodRemarkKind = NonNullable<PodCheckInput["remarkKind"]>;

export const POD_CONDITIONS: { value: PodCondition; label: string; hint: string }[] = [
  { value: "CLEAN", label: "Clean", hint: "No remarks on the CMR / delivery note" },
  { value: "REMARKS", label: "With remarks", hint: "Damage, missing pieces or other notes by the receiver: opens an exception, which holds Billing until it is closed" },
];

export const POD_REMARK_KINDS: { value: PodRemarkKind; label: string }[] = [
  { value: "DAMAGE", label: "Damage" },
  { value: "SHORTAGE", label: "Shortage (missing pieces)" },
  { value: "OTHER", label: "Other" },
];

/** The beginning of the "Needs attention" reason a POD to check gives (consignmentRules POD_TO_CHECK). */
export const POD_TO_CHECK_PREFIX = "POD to check";

export interface PodCheckDraft {
  condition: PodCondition | null;
  remarkKind: PodRemarkKind | null;
  remarks: string;
}

/** A check to fill in, started from the haulier's own word on its POD when there is one (what the remarks are about is still asked). */
export function podCheckDraft(haulier?: { haulierCondition: PodCondition | null; haulierRemarks: string } | null): PodCheckDraft {
  return { condition: haulier?.haulierCondition ?? null, remarkKind: null, remarks: haulier?.haulierCondition === "REMARKS" ? haulier.haulierRemarks : "" };
}

/** What the check still needs, or null. `hubNotedDamage`: our warehouse has an open Damaged / Short exception for the job. */
export function podCheckProblem(d: PodCheckDraft, hubNotedDamage = false): string | null {
  if (!d.condition) return "Say how the POD came back: clean, or with remarks";
  if (d.condition === "CLEAN" && hubNotedDamage) return "Our warehouse noted damaged or missing pieces on this job: check the POD with remarks";
  if (d.condition === "REMARKS") {
    if (!d.remarkKind) return "Say what the remarks are about";
    const n = d.remarks.trim().length;
    if (n < 3) return "Write what the POD says (at least 3 characters)";
    if (n > 1000) return "Keep what the POD says to 1,000 characters";
  }
  return null;
}

/** The check as it is sent. */
export const podCheckToSend = (d: PodCheckDraft): PodCheckInput =>
  d.condition === "REMARKS" ? { condition: "REMARKS", remarkKind: d.remarkKind, remarks: d.remarks.trim() } : { condition: "CLEAN" };

/** One line on a checked POD: how it came back, who checked it and when. */
export function podCheckText(check: PodCheck): string {
  const who = `${check.by}, ${businessDateTime(check.at)}`;
  if (check.condition === "CLEAN") return `POD checked: clean, no remarks — ${who}`;
  if (check.condition === "REMARKS") return `POD checked with remarks: ${check.remarks} — ${who}`;
  return `POD received before the POD check was asked: counted as checked (${businessDateTime(check.at)})`;
}

/** The haulier's own word on the POD it uploaded, in words; null when it gave none. */
export function haulierWordText(doc: { source: string; haulierCondition: PodCondition | null; haulierRemarks: string } | null | undefined): string | null {
  if (!doc || doc.source !== "HAULIER" || !doc.haulierCondition) return null;
  return doc.haulierCondition === "CLEAN" ? "The haulier says: clean, no remarks on the CMR / delivery note." : `The haulier says: with remarks — ${doc.haulierRemarks}`;
}

/** Whether our warehouse has an open Damaged or Short exception for the job (LTL). */
export const hubNotedDamage = (exceptions: { kind: string; status: string }[]): boolean =>
  exceptions.some((x) => x.status === "open" && (x.kind === "Damaged" || x.kind === "Short"));
