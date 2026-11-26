import type { GateEvent } from "../schemas/gateMovement.schema";
import { STORAGE_CZK_PER_WM, STORAGE_MIN_CZK } from "./storage";

// "Charges to bill" (Owl Council 2, F5): no chargeable warehouse work reached an invoice line -
// storage was display only, and stripping, stuffing, re-weighing, labels and surveys were billed by
// memory. For each gate record of a job this lists what the warehouse did that may be charged, as
// PROPOSED selling lines: Operations accept one (the owner's answer: proposed, never written by
// themselves), and it becomes a line on the job's Selling.
//
// Storage has a tariff (the storage clock), so its line comes priced. The other work has no price
// list in the app: its line comes with what was done and how often, and the one accepting gives the
// price. Pure (tests/chargesToBill.test.ts).

// Written out (not derived from the list): the type is part of an API answer, which Encore reads.
export type ChargeKey = "storage" | "stripping" | "stuffing" | "reweigh" | "labels" | "survey";
export const CHARGE_KEYS: readonly ChargeKey[] = ["storage", "stripping", "stuffing", "reweigh", "labels", "survey"];
export const isChargeKey = (k: unknown): k is ChargeKey => typeof k === "string" && (CHARGE_KEYS as readonly string[]).includes(k);

/** The reference a charge keeps on the job's selling line: one live line per reference. */
export const chargeRef = (movementId: string, key: ChargeKey) => `warehouse:${movementId.toLowerCase()}:${key}`;

export interface ChargeProposal {
  key: ChargeKey;
  ref: string;
  /** What it is, in a word or two: "Storage", "Re-weigh". */
  label: string;
  /** Charge code of the selling line. */
  category: string;
  /** The selling line's text. */
  description: string;
  qty: number;
  unit: string;
  /** Per unit, in CZK; null when the app has no tariff for it - the one accepting gives the price. */
  unitPriceCzk: number | null;
  /** qty × unit price; null without a tariff. */
  amountCzk: number | null;
  /** Why it is proposed, for the one deciding. */
  basis: string;
  /** Storage only: the cargo is still in the warehouse, so the days still grow. */
  running: boolean;
}

export interface ChargeSource {
  id: string;
  /** The position's reference (WCZ...), else the gate reference. */
  ref: string;
  storage: { started: boolean; stopped: boolean; startDate: string; stopDate: string; freeDays: number; chargeableDays: number; wm: number; dailyCzk: number; estimatedCzk: number };
  events: readonly GateEvent[];
}

const times = (n: number) => (n === 1 ? "once" : `${n} times`);
const count = (events: readonly GateEvent[], kind: string, voided?: string) => Math.max(0, events.filter((e) => e.kind === kind).length - (voided ? events.filter((e) => e.kind === voided).length : 0));
const round2 = (n: number) => Math.round(n * 100) / 100;

/** What the warehouse did on this gate record that may be charged, the priced line first. */
export function chargesToBill(m: ChargeSource): ChargeProposal[] {
  const out: ChargeProposal[] = [];
  const line = (key: ChargeKey, p: Omit<ChargeProposal, "key" | "ref" | "running"> & { running?: boolean }) => out.push({ key, ref: chargeRef(m.id, key), running: false, ...p });
  const s = m.storage;
  if (s.started && s.chargeableDays > 0) {
    const until = s.stopped ? s.stopDate : "still in the warehouse";
    line("storage", {
      label: "Storage",
      category: "cfs_storage",
      description: `Warehouse storage ${m.ref}: ${s.chargeableDays} day${s.chargeableDays === 1 ? "" : "s"} after ${s.freeDays} free`,
      qty: s.chargeableDays,
      unit: "day",
      unitPriceCzk: s.dailyCzk,
      amountCzk: round2(s.chargeableDays * s.dailyCzk),
      basis: `In the warehouse from ${s.startDate} (${until}); ${s.wm} W/M × CZK ${STORAGE_CZK_PER_WM} a day, at least CZK ${STORAGE_MIN_CZK} a day`,
      running: !s.stopped,
    });
  }
  const untariffed = (key: ChargeKey, label: string, category: string, qty: number, unit: string, what: string, basis: string) =>
    line(key, { label, category, description: `${what} ${m.ref}`, qty, unit, unitPriceCzk: null, amountCzk: null, basis });
  // Stripped out of a container at the tally; a tally taken back is no work done.
  if (count(m.events, "tallyReceived", "tallyVoided") > 0) untariffed("stripping", "Stripping", "cfs_destination", 1, "position", "Stripping / deconsolidation", "Ticked received at the stripping tally");
  // Stuffed into a container; taken out again is no work to charge.
  if (count(m.events, "leftInContainer", "leftInContainerVoided") > 0) untariffed("stuffing", "Stuffing", "cfs_origin", 1, "position", "Stuffing / consolidation", "Left in a container");
  const reweighs = count(m.events, "reweighed");
  if (reweighs > 0) untariffed("reweigh", "Re-weigh", "handling", reweighs, "weighing", "Re-weighing", `Re-weighed ${times(reweighs)}`);
  const labels = count(m.events, "labelPrinted");
  if (labels > 0) untariffed("labels", "Labels", "handling", labels, "print", "Labelling", `Labels printed ${times(labels)}`);
  // A survey saved many times is one survey.
  if (count(m.events, "surveySaved") > 0) untariffed("survey", "Survey", "handling", 1, "survey", "Cargo survey with photos", "A cargo survey was saved");
  return out;
}

/** The price a charge is accepted at: its tariff, else the one given - or why it is not taken. */
export function acceptedPrice(p: ChargeProposal, given: number | null | undefined): { unitPriceCzk: number } | { refused: string } {
  if (given === undefined || given === null) {
    return p.unitPriceCzk === null ? { refused: `${p.label}: give the price per ${p.unit} — the app has no tariff for it` } : { unitPriceCzk: p.unitPriceCzk };
  }
  if (typeof given !== "number" || !Number.isFinite(given) || given < 0 || given > 10_000_000) return { refused: `${p.label}: the price per ${p.unit} must be 0 or more` };
  return { unitPriceCzk: round2(given) };
}

/** A proposal with the selling line it was accepted as (null = still to accept). */
export interface ChargeToBill extends ChargeProposal {
  accepted: { sellingId: string; qty: number; unitPrice: number; amount: number; currency: string; addedAt: string } | null;
  /**
   * Accepted, and the storage has grown since (or the line was changed): what the tariff says now less
   * the line, in CZK; null when it agrees, has no tariff, or the line is in another currency.
   */
  differsByCzk: number | null;
}

export function withAccepted(p: ChargeProposal, line: { sellingId: string; qty: number; unitPrice: number; amount: number; currency: string; addedAt: string } | undefined): ChargeToBill {
  if (!line) return { ...p, accepted: null, differsByCzk: null };
  const diff = p.amountCzk !== null && line.currency === "CZK" ? round2(p.amountCzk - line.amount) : null;
  return { ...p, accepted: line, differsByCzk: diff !== null && Math.abs(diff) >= 0.01 ? diff : null };
}

export const CHARGE_ACCEPTED_EVENT = "chargeAccepted";
