// The customs facts of a Co-Loading box as its pages show them (Council Outlay 19, C5). Pure, so it is tested without
// React. The server decides which shipments want an export MRN (api lib/coLoadingCustoms) and judges a mark again.

import { isAboard, type BoxUtilization } from "./boxUtilization";
import { loadStateOf } from "./loadState";

type Row = Pick<BoxUtilization["rows"][number], "shipmentId" | "jobNumber" | "counted" | "loadState" | "exportMrn">;

/** "4 of 12 without export MRN"; "" when each has one, or none is wanted. */
export const exportMrnWords = (mrn: { missing: number; of: number } | null | undefined): string => (mrn && mrn.missing > 0 ? `${mrn.missing} of ${mrn.of} without export MRN` : "");

/** Of the shipments in the box that want an export MRN, how many have none; null where none wants one. */
export function exportMrnOf(rows: readonly Row[]): { missing: number; of: number } | null {
  const wanted = rows.filter((r) => isAboard(r) && r.exportMrn);
  return wanted.length > 0 ? { missing: wanted.filter((r) => r.exportMrn === "missing").length, of: wanted.length } : null;
}

/** Those of these shipments that would now be marked Loaded without an export MRN: their job numbers. One Loaded already was answered for. */
export const loadedWithoutMrn = (rows: readonly Row[], shipmentIds: readonly string[]): string[] =>
  rows.filter((r) => shipmentIds.includes(r.shipmentId) && r.exportMrn === "missing" && loadStateOf(r) !== "loaded").map((r) => r.jobNumber);

/** The same of the ones "the rest was loaded" marks as the sailing leaves. */
export const restWithoutMrn = (rows: readonly Row[]): string[] => rows.filter((r) => r.counted && r.exportMrn === "missing" && ["booked", "in_hub"].includes(loadStateOf(r))).map((r) => r.jobNumber);

/** What the question says: "CZ1, CZ2 have no export MRN." */
export const noMrnWords = (jobNumbers: readonly string[]): string => `${jobNumbers.join(", ")} ${jobNumbers.length === 1 ? "has" : "have"} no export MRN.`;
export const NO_MRN_REASON_MAX = 300;
