// The customs facts of a Co-Loading box (Council Outlay 19, C5): an export shipment leaves the country on its MRN, so a box
// says how many of its shipments have none, and one is marked Loaded without it only with a reason its history keeps. Pure.

import { validMrn } from "../../../lib/mrn";
import type { BoxUtilizationRow, CoLoadingCustomsFacts } from "../interfaces/interfaces";
import { aboard } from "./coLoadingLoadState";
import { needsCustoms, shownCustomsStatus, type DocumentFact } from "./managersCockpitExtra";

/** What of a shipment says whether customs clears it, and how far that is. */
export type CustomsOf = Parameters<typeof needsCustoms>[0] & { customsStatus?: string | null; customsOffice?: string | null };

/** Whether an export MRN is wanted for this shipment in a box of this direction, and there: undefined where none is wanted (import, C-Goods, a road job with nothing for customs). */
export function exportMrnOf(s: CustomsOf, direction: string): "given" | "missing" | undefined {
  if (direction !== "export" || !needsCustoms(s)) return undefined;
  return validMrn(s.mrn) ? "given" : "missing";
}

/** The customs facts of a shipment as the box's list shows them; null where customs does not clear it. */
export const customsFactsOf = (s: CustomsOf, documents: readonly Pick<DocumentFact, "documentType" | "customsStatus">[]): CoLoadingCustomsFacts | null =>
  needsCustoms(s) ? { status: shownCustomsStatus(s.customsStatus ?? "", documents), mrn: (s.mrn ?? "").trim(), office: (s.customsOffice ?? "").trim() } : null;

/** Of the shipments in the box that want an export MRN, how many have none; null where none wants one. */
export function mrnMissingIn(rows: readonly Pick<BoxUtilizationRow, "counted" | "loadState" | "exportMrn">[]): { missing: number; of: number } | null {
  const wanted = rows.filter((r) => aboard(r) && r.exportMrn !== undefined);
  return wanted.length > 0 ? { missing: wanted.filter((r) => r.exportMrn === "missing").length, of: wanted.length } : null;
}

/** The most the reason for loading without an export MRN may hold. */
export const NO_MRN_REASON_MAX = 300;

const jobsOf = (jobNumbers: readonly string[]) => [...jobNumbers].sort().join(", ");

/** Why these shipments with no export MRN are not marked Loaded with this reason, or null when they are. */
export function noMrnRefusal(jobNumbers: readonly string[], reason: string | undefined): string | null {
  if (jobNumbers.length === 0) return null;
  const text = (reason ?? "").trim();
  if (text.length > NO_MRN_REASON_MAX) return `Keep the reason to ${NO_MRN_REASON_MAX} characters.`;
  return text ? null : `${jobsOf(jobNumbers)} ${jobNumbers.length === 1 ? "has" : "have"} no export MRN: say why ${jobNumbers.length === 1 ? "it is" : "they are"} loaded all the same.`;
}

/** What the sailing's history keeps of it: "no export MRN on CZ1, CZ2: customs system down"; "" for none. */
export const noMrnWords = (jobNumbers: readonly string[], reason: string | undefined): string => (jobNumbers.length > 0 ? `no export MRN on ${jobsOf(jobNumbers)}: ${(reason ?? "").trim()}` : "");
