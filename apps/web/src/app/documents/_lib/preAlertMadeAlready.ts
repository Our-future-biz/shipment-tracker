import { ErrCode, isAPIError } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { mblToMasterJobUpdate } from "./extraction";

// A pre-alert read again: what the company made from it already. The server says which houses have
// a live shipment and which master job has the Master B/L (extraction asks Shipments on every
// answer), and refuses a second shipment of a House B/L (409). The review shows such a house as
// created, links to its job and creates nothing; the houses go to the master job that has the MBL.

export type MadeAlready = interfaces.ReadingMadeAlready;

export const MASTER_BOL = "Master BoL Number";

/** For each house of a batch answer, in step with its shipments: the shipment made already, or null. */
export function housesMadeAlready(res: Pick<interfaces.ExtractHblResult, "shipments" | "existing">): (MadeAlready | null)[] {
  return (res.shipments ?? []).map((_, i) => res.existing?.[i] ?? null);
}

/** The shipment a refused create names (409: its House B/L has one already), or null for any other failure. */
export function houseRefusedAsMade(err: unknown): MadeAlready | null {
  if (!isAPIError(err) || err.code !== ErrCode.AlreadyExists) return null;
  const { shipmentId, jobNumber } = (err.details ?? {}) as { shipmentId?: unknown; jobNumber?: unknown };
  return typeof shipmentId === "string" && typeof jobNumber === "string" ? { id: shipmentId, number: jobNumber } : null;
}

/** The other master job a refused save names as having its Master B/L already (nothing was saved); null for any other failure. */
export function masterBolAlsoOn(err: unknown): string | null {
  if (!isAPIError(err) || err.code !== ErrCode.FailedPrecondition) return null;
  const { duplicateMasterBol } = (err.details ?? {}) as { duplicateMasterBol?: { mczNumber?: unknown } };
  return typeof duplicateMasterBol?.mczNumber === "string" ? duplicateMasterBol.mczNumber : null;
}

/** Why the server refused to link a shipment to a master job ("cancelled", "deleted", ...); null for any other failure. */
export function notLinkedReason(err: unknown): string | null {
  if (!isAPIError(err)) return null;
  const { notLinked } = (err.details ?? {}) as { notLinked?: { reason?: unknown } };
  return typeof notLinked?.reason === "string" ? notLinked.reason : null;
}

/** Whether a shipment was refused because the master job it was to go on has been deleted (not: the shipment itself). */
export const masterJobGone = (err: unknown): boolean =>
  isAPIError(err) && !notLinkedReason(err) && ((err.code === ErrCode.NotFound && /master job|master-job|MCZ/i.test(err.message)) || (err.code === ErrCode.Aborted && err.message.includes("deleted meanwhile")));

/** The Master B/L labels whose field a refused save names as changed by somebody meanwhile; none for any other refusal. */
export function changedMblLabels(err: unknown, mblInfo: Record<string, string>): string[] {
  if (!isAPIError(err) || err.code !== ErrCode.Aborted) return [];
  const { changed } = (err.details ?? {}) as { changed?: { field: string }[] };
  const fields = new Set((Array.isArray(changed) ? changed : []).map((c) => c.field));
  return Object.keys(mblInfo).filter((label) => Object.keys(mblToMasterJobUpdate(mblInfo, { [label]: true })).some((field) => fields.has(field)));
}

/** The job numbers of the houses made before, each once, in the order met. */
export function madeAlreadyNumbers(existing: readonly (MadeAlready | null)[]): string[] {
  return [...new Set(existing.flatMap((e) => (e ? [e.number] : [])))];
}

// A B/L number as two are compared (as the server's billOfLadingKey): letters, also with an accent, and digits, upper case.
export const bolKey = (ref: string | null | undefined) => (ref ?? "").toUpperCase().replace(/[^A-Z0-9À-ÖØ-öø-ɏ]/g, "");

/**
 * The Master B/L the houses read name, when every house names one and the same; "" otherwise. Review of
 * system-22: a house naming none no longer leaves it to the others (one misread B/L was "named by every House
 * B/L" and took every house to its consolidation). The server's copy (extraction pipeline) has the same rule.
 */
export function housesMasterBol(houses: readonly Record<string, string>[]): string {
  const named = houses.map((h) => (h[MASTER_BOL] ?? "").trim());
  return named.length > 0 && named.every((b) => bolKey(b)) && new Set(named.map(bolKey)).size === 1 ? (named[0] ?? "") : "";
}

/**
 * The Master B/L of the houses the review shows ("Master B/L from the houses"), ticked to be filed like a read
 * one: only when no Master B/L number was read, and every house names the same one ("" when one names none or two differ).
 */
export function housesMasterBolShown(info: Record<string, string> | null, houses: readonly Record<string, string>[]): string {
  return bolKey(info?.[MASTER_BOL]) ? "" : housesMasterBol(houses);
}

/**
 * The Master B/L a new master job is asked for: the one read, when it is ticked to be filed onto it.
 * With no Master B/L number read (no Master B/L page), the one the houses agree on (mock test run F3:
 * the master job was made without it, so a second read found none and offered a second master job),
 * when it is left ticked on the review (`housesTicked`; mock test run F3, m1: it was used unseen).
 */
export function masterBolToFile(
  info: Record<string, string> | null,
  ticked: Record<string, boolean>,
  houses: readonly Record<string, string>[] = [],
  housesTicked = true,
): string {
  if (!bolKey(info?.[MASTER_BOL])) return housesTicked ? housesMasterBol(houses) : "";
  return ticked[MASTER_BOL] ? (info?.[MASTER_BOL] ?? "").trim() : "";
}

/**
 * Of the Master B/L a new master job is asked for (`filed`, masterBolToFile's answer): the one taken from the
 * houses, kept with the batch's master job for its summary; "" when it is the one read from a Master B/L page.
 */
export function housesMblFiled(info: Record<string, string> | null, filed: string): string {
  return bolKey(info?.[MASTER_BOL]) ? "" : filed.trim();
}

/**
 * The summary's line on the houses' Master B/L the batch's master job was made with or found by (kept when it
 * was, review of system-22: worked out again from every house loaded at the end, a later batch naming another
 * B/L dropped it from a master job made with it).
 */
export function housesMblNote(filed: string | undefined): string {
  return filed ? `Master B/L ${filed} taken from the House B/Ls` : "";
}

/**
 * The Master B/Ls the houses loaded name other than `filed` (the one taken from the houses), each once, as read
 * first: a later batch's houses under another consolidation (review of system-22). None when none was filed.
 */
export function otherHousesMbls(filed: string, houses: readonly Record<string, string>[]): string[] {
  if (!bolKey(filed)) return [];
  const others = new Map<string, string>();
  for (const h of houses) {
    const bol = (h[MASTER_BOL] ?? "").trim();
    const key = bolKey(bol);
    if (key && key !== bolKey(filed) && !others.has(key)) others.set(key, bol);
  }
  return [...others.values()];
}
