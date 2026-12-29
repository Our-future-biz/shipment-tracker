import type { GateEvent } from "../schemas/gateMovement.schema";
import { STORAGE_CZK_PER_WM, STORAGE_MIN_CZK } from "./storage";
import { standingStorageWaiver, storageAfterWaiver } from "./storageWaiver";
import { toChargeCode } from "../../../lib/chargeCodes";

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

/** The gate record and the charge a selling line's reference names; null for a line no warehouse charge made. */
export function chargeOfRef(ref: string): { movementId: string; key: ChargeKey } | null {
  const [, movementId, key] = /^warehouse:([0-9a-f-]{36}):([a-z]+)$/i.exec(ref ?? "") ?? [];
  return movementId && isChargeKey(key) ? { movementId: movementId.toLowerCase(), key } : null;
}

/** What each charge is called, its charge code and what it is counted in. */
const CHARGE_WORDS: Record<ChargeKey, { label: string; category: string; unit: string }> = {
  storage: { label: "Storage", category: "cfs_storage", unit: "day" },
  stripping: { label: "Stripping", category: "cfs_destination", unit: "position" },
  stuffing: { label: "Stuffing", category: "cfs_origin", unit: "position" },
  reweigh: { label: "Re-weigh", category: "handling", unit: "weighing" },
  labels: { label: "Labels", category: "handling", unit: "print" },
  survey: { label: "Survey", category: "handling", unit: "survey" },
};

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

/**
 * The house stands as received at its stripping tally. Read in the order things happened (Test
 * Council S4-07): ticks minus voids lost the charge of a house first ticked "Not arrived" - a
 * void of that tick, which received nothing, cancelled the later "Received" (1 - 1 = 0).
 */
export function strippedAtTally(events: readonly GateEvent[]): boolean {
  let received = false;
  for (const e of events) {
    if (e.kind === "tallyReceived") received = true;
    // A void takes back the tick standing at that moment, whatever it said; "Not arrived" received nothing.
    else if (e.kind === "tallyVoided" || e.kind === "tallyNotArrived") received = false;
  }
  return received;
}

/** What the warehouse did on this gate record that may be charged, the priced line first. */
export function chargesToBill(m: ChargeSource): ChargeProposal[] {
  const out: ChargeProposal[] = [];
  const line = (key: ChargeKey, p: Omit<ChargeProposal, "key" | "ref" | "running"> & { running?: boolean }) => out.push({ key, ref: chargeRef(m.id, key), running: false, ...p });
  const s = m.storage;
  if (s.started && s.chargeableDays > 0) {
    const until = s.stopped ? s.stopDate : "still in the warehouse";
    line("storage", {
      ...CHARGE_WORDS.storage,
      description: `Warehouse storage ${m.ref}: ${s.chargeableDays} day${s.chargeableDays === 1 ? "" : "s"} after ${s.freeDays} free`,
      qty: s.chargeableDays,
      unitPriceCzk: s.dailyCzk,
      amountCzk: round2(s.chargeableDays * s.dailyCzk),
      basis: `In the warehouse from ${s.startDate} (${until}); ${s.wm} W/M × CZK ${STORAGE_CZK_PER_WM} a day, at least CZK ${STORAGE_MIN_CZK} a day`,
      running: !s.stopped,
    });
  }
  const untariffed = (key: ChargeKey, qty: number, what: string, basis: string) => line(key, { ...CHARGE_WORDS[key], description: `${what} ${m.ref}`, qty, unitPriceCzk: null, amountCzk: null, basis });
  // Stripped out of a container at the tally; a tally taken back is no work done.
  if (strippedAtTally(m.events)) untariffed("stripping", 1, "Stripping / deconsolidation", "Ticked received at the stripping tally");
  // Stuffed into a container; taken out again is no work to charge.
  if (count(m.events, "leftInContainer", "leftInContainerVoided") > 0) untariffed("stuffing", 1, "Stuffing / consolidation", "Left in a container");
  const reweighs = count(m.events, "reweighed");
  if (reweighs > 0) untariffed("reweigh", reweighs, "Re-weighing", `Re-weighed ${times(reweighs)}`);
  const labels = count(m.events, "labelPrinted");
  if (labels > 0) untariffed("labels", labels, "Labelling", `Labels printed ${times(labels)}`);
  // A survey saved many times is one survey.
  if (count(m.events, "surveySaved") > 0) untariffed("survey", 1, "Cargo survey with photos", "A cargo survey was saved");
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

/** A selling line the job holds already under the proposal's charge code - not one this card added. */
export interface ChargeSameCode {
  sellingId: string;
  description: string;
  /** qty × unit price */
  amount: number;
  currency: string;
}

/** A proposal taken off the "to add" count by a person: billed another way, not chargeable, or waived at the gate. */
export interface ChargeDismissal {
  /** billed | not_chargeable | waived (storage: a manager waived it on the release gates, and takes it back there) */
  how: string;
  reason: string;
  by: string;
  at: string;
}

/** A proposal with the selling line it was accepted as (null = still to accept). */
export interface ChargeToBill extends ChargeProposal {
  accepted: { sellingId: string; qty: number; unitPrice: number; amount: number; currency: string; addedAt: string; invoiced: boolean } | null;
  /**
   * Accepted, and the storage has grown since (or the line was changed): what the tariff says now less
   * the line, in CZK; null when it agrees, has no tariff, or the line is in another currency.
   */
  differsByCzk: number | null;
  /**
   * Storage on an issued invoice - a line nobody can change - that has grown since (fault 95): the days no line
   * bills yet, which "Add" puts on a line of their own; null otherwise.
   */
  moreDaysToAdd: number | null;
  /**
   * The job's other selling lines of the same charge code (Test Council S4-05): the quote's "CFS
   * deconsolidation", storage typed by hand. Shown beside the proposal, which then is not counted
   * as "to add" - it may be billed there already.
   */
  sameCode: ChargeSameCode[];
  /** Set aside by a person as billed already or not chargeable; null when it is still proposed. */
  dismissed: ChargeDismissal | null;
  /**
   * Storage only: days of it were set aside before and the cargo stayed on (review B-M3). The row
   * keeps who set them aside and why, and "Add" bills only the days since - never the same days twice.
   */
  setAsideBefore: ChargeSetAsideBefore | null;
  /** Storage only: a manager waived it, or part of it, on the release gates; null when no waiver stands. */
  waived: ChargeWaived | null;
  /**
   * On the job's Selling, but the work behind it was taken back since (a tally or a gate-out voided):
   * nothing proposes it any more, and the line still bills - change or delete it on Costs Breakdown.
   * Always with `accepted`.
   */
  withdrawn: boolean;
}

/** A storage set-aside the days have grown beyond. */
export interface ChargeSetAsideBefore {
  /** billed | not_chargeable */
  how: string;
  reason: string;
  by: string;
  at: string;
  /** The chargeable days that were set aside. */
  days: number;
  /** The days since: what "Add" bills. */
  moreDays: number;
  /** moreDays × the tariff, in CZK; null without a tariff. */
  moreAmountCzk: number | null;
}

/** Storage waived at the gate ("Storage settled: waived CZK 480"), and what that leaves to bill. */
export interface ChargeWaived {
  amountCzk: number;
  reason: string;
  by: string;
  at: string;
  /** The chargeable days it was waived at. */
  days: number;
  /** The days still to bill - those since, or what a waiver of a part left - and what they come to. "Add" bills only these. */
  leftDays: number;
  leftCzk: number;
  /** What a line added before the waiver bills of the waived money: to change or credit. 0 when nothing. */
  onSellingCzk: number;
}

/** A selling line accepted from a warehouse charge, as Invoicing tells it. */
export interface AcceptedLine {
  sellingId: string;
  qty: number;
  unitPrice: number;
  amount: number;
  currency: string;
  addedAt: string;
  invoiced?: boolean;
}

/**
 * What the job's lines of one charge bill together: storage that grew after its invoice has a second line for the days
 * since (fault 95). Named by the first; on an invoice when every one is. Undefined without a line.
 */
export function linesTogether<T extends AcceptedLine>(lines: readonly T[]): T | undefined {
  const [first, ...more] = lines;
  if (!first || !more.length) return first;
  const same = lines.filter((l) => l.currency === first.currency);
  return {
    ...first,
    qty: round2(lines.reduce((sum, l) => sum + l.qty, 0)),
    amount: round2(same.reduce((sum, l) => sum + l.amount, 0)),
    invoiced: lines.every((l) => l.invoiced === true),
  };
}

export function withAccepted(
  p: ChargeProposal,
  line: AcceptedLine | undefined,
  /** `lines`: the lines `line` stands for, each with its own day (linesTogether); left out, `line` itself. */
  job: { events?: readonly GateEvent[]; others?: readonly JobSellingLine[]; lines?: readonly AcceptedLine[] } = {},
): ChargeToBill {
  const events = job.events ?? [];
  const waived = waivedCharge(p, events, job.lines ?? (line ? [line] : []));
  const waivedAway = waived && !waived.leftDays ? { how: "waived", reason: waived.reason, by: waived.by, at: waived.at } : null;
  const seen = {
    sameCode: sameCodeLines(p, job.others ?? []),
    dismissed: line ? null : (dismissalOf(events, p) ?? waivedAway),
    // With a waiver standing, `waived` says what is left, the set-aside days taken off too.
    setAsideBefore: line || waived ? null : setAsideBefore(events, p),
    waived,
    withdrawn: false,
  };
  if (!line) return { ...p, accepted: null, differsByCzk: null, moreDaysToAdd: null, ...seen };
  const { sellingId, qty, unitPrice, amount, currency, addedAt } = line;
  const accepted = { sellingId, qty, unitPrice, amount, currency, addedAt, invoiced: line.invoiced === true };
  if (waived) return { ...p, accepted, differsByCzk: waived.leftCzk > 0 && currency === "CZK" ? waived.leftCzk : null, moreDaysToAdd: line.invoiced === true && waived.leftDays > 0 ? waived.leftDays : null, ...seen };
  // A line added for the days beyond a set-aside is measured against those days, not the whole storage.
  const aside = p.key === "storage" ? storageDaysSetAside(events) : 0;
  const beyondAside = aside > 0 && p.unitPriceCzk !== null && line.qty <= p.qty - aside;
  const expected = p.amountCzk === null ? null : beyondAside && p.unitPriceCzk !== null ? round2((p.qty - aside) * p.unitPriceCzk) : p.amountCzk;
  const diff = expected !== null && line.currency === "CZK" ? round2(expected - line.amount) : null;
  const more = p.key === "storage" && line.invoiced === true ? (beyondAside ? p.qty - aside : p.qty) - line.qty : 0;
  return { ...p, accepted, differsByCzk: diff !== null && Math.abs(diff) >= 0.01 ? diff : null, moreDaysToAdd: more > 0 ? more : null, ...seen };
}

/** The storage waiver standing on the record, with what it leaves to bill; null for other work, and without one. */
export function waivedCharge(p: Pick<ChargeProposal, "key" | "qty" | "unitPriceCzk">, events: readonly GateEvent[], lines: readonly AcceptedLine[]): ChargeWaived | null {
  const waiver = p.key === "storage" && p.unitPriceCzk ? standingStorageWaiver(events) : null;
  if (!waiver) return null;
  const { amountCzk, reason, by, at } = waiver;
  return { amountCzk, reason, by, at, ...storageAfterWaiver(waiver, { days: p.qty, dailyCzk: p.unitPriceCzk! }, storageDaysSetAside(events), lines) };
}

/** Why waived storage is not added to Selling. */
export const waivedRefusal = (w: Pick<ChargeWaived, "amountCzk" | "by">): string =>
  `Storage: CZK ${w.amountCzk.toLocaleString("en-GB")} was waived at the gate${w.by ? ` by ${w.by}` : ""}, so nothing is left to bill — a manager takes the waiver back on the gate record first`;

/** Storage as it is added to Selling with a waiver standing: only what the waiver left (said in the line's text). */
export function leftAfterWaiver(p: ChargeProposal, waived: ChargeWaived): ChargeProposal {
  const { leftDays, leftCzk } = waived;
  const unitPriceCzk = round2(leftCzk / leftDays);
  // Every day left at the tariff: whole days. Below it, a part of the days up to the waiver was given away.
  const text = `${p.description} — the ${leftDays} day${leftDays === 1 ? "" : "s"} ${unitPriceCzk === p.unitPriceCzk ? "not waived" : "to bill, less what was waived"}`;
  return { ...p, qty: leftDays, unitPriceCzk, amountCzk: round2(leftDays * unitPriceCzk), description: text.length > 500 ? text.slice(0, 500) : text };
}

/**
 * The chargeable days that are settled once "Storage settled" is ticked on the record's own storage
 * charge: what its lines bill, with the days set aside and the days waived.
 */
export function storageDaysCovered(storage: { days: number; dailyCzk: number }, events: readonly GateEvent[], lines: readonly AcceptedLine[]): number {
  const waived = waivedCharge({ key: "storage", qty: storage.days, unitPriceCzk: storage.dailyCzk }, events, lines);
  return waived ? Math.max(0, storage.days - waived.leftDays) : Math.round(lines.reduce((sum, l) => sum + l.qty, 0)) + storageDaysSetAside(events);
}

/**
 * A line on the job's Selling whose charge nothing proposes any more (review of fix step 4: a stripping
 * added to Selling dropped off the card once its tally was voided, and went on billing). Shown as the
 * line it is, `withdrawn`, for someone to change or delete on Costs Breakdown; it is never "to add".
 */
export function withdrawnCharge(key: ChargeKey, line: AcceptedLine & { ref: string; description: string }): ChargeToBill {
  return {
    key,
    ref: line.ref,
    ...CHARGE_WORDS[key],
    description: line.description,
    qty: line.qty,
    unitPriceCzk: null,
    amountCzk: null,
    basis: "The work was taken back after this line was added to Selling — the line still bills",
    running: false,
    accepted: { sellingId: line.sellingId, qty: line.qty, unitPrice: line.unitPrice, amount: line.amount, currency: line.currency, addedAt: line.addedAt, invoiced: line.invoiced === true },
    differsByCzk: null,
    moreDaysToAdd: null,
    sameCode: [],
    dismissed: null,
    setAsideBefore: null,
    waived: null,
    withdrawn: true,
  };
}

export const CHARGE_ACCEPTED_EVENT = "chargeAccepted";

// ---------- What the job's Selling holds already, and proposals set aside (Test Council S4-05) ----------
// The card proposed what the job's Selling already held - the quote's "Destination CFS handling /
// deconsolidation", storage typed by hand for the live period - and its only button was "Add to
// Selling": the job was billed twice, or carried "1 to add" for good.

/** A selling line of the job that no warehouse charge made. */
export interface JobSellingLine {
  sellingId: string;
  /** Charge code, or text typed before the catalogue. */
  category: string;
  description: string;
  amount: number;
  currency: string;
}

/**
 * A selling line of the job as the release gates' "invoiced" pick-list offers it (Test Council S4-Q2):
 * the lines accepted from a warehouse charge first, then the job's other lines.
 */
export interface JobSellingPick {
  sellingId: string;
  description: string;
  amount: number;
  currency: string;
  /** The warehouse charge it was accepted from (storage, stripping, …); "" for the job's other lines. */
  charge: string;
}

/** The job's other selling lines under the proposal's charge code. */
export const sameCodeLines = (p: Pick<ChargeProposal, "category">, others: readonly JobSellingLine[]): ChargeSameCode[] => {
  const code = toChargeCode(p.category);
  return others.filter((o) => toChargeCode(o.category ?? "") === code).map((o) => ({ sellingId: o.sellingId, description: o.description, amount: o.amount, currency: o.currency }));
};

export const CHARGE_DISMISSED_EVENT = "chargeDismissed";
export const CHARGE_PROPOSED_AGAIN_EVENT = "chargeProposedAgain";
export const DISMISS_REASON_MIN = 5;
export const DISMISS_REASON_MAX = 500;
/** How a proposal is set aside. Written out (not derived): the type is part of an API request, which Encore reads. */
export type ChargeDismissHow = "billed" | "not_chargeable";
export const DISMISS_HOWS: readonly ChargeDismissHow[] = ["billed", "not_chargeable"];
const DISMISS_WORDS: Record<string, string> = { billed: "already billed", not_chargeable: "not chargeable" };
export const dismissWords = (how: string): string => DISMISS_WORDS[how] ?? how;

/** A dismissal as the record's History keeps it: which charge, how, and at what quantity (storage: the days then). */
export type ChargeDismissedEvent = GateEvent & { charge?: string; how?: string; qty?: number };

/** Why a proposal is not set aside, or null. */
export function dismissRefusal(input: { how?: string | null; reason?: string | null }): string | null {
  if (!(DISMISS_HOWS as readonly string[]).includes((input.how ?? "").trim())) return "Say why it is not added: already billed, or not chargeable";
  const reason = (input.reason ?? "").trim();
  if (reason.length < DISMISS_REASON_MIN) return `Say where it is billed, or why it is not charged (at least ${DISMISS_REASON_MIN} characters)`;
  if (reason.length > DISMISS_REASON_MAX) return `Keep the reason to ${DISMISS_REASON_MAX} characters`;
  return null;
}

export const dismissedEvent = (p: Pick<ChargeProposal, "key" | "label" | "qty">, how: string, reason: string, at: string, by: string): ChargeDismissedEvent => ({
  kind: CHARGE_DISMISSED_EVENT,
  label: `Charge to bill set aside: ${p.label} — ${dismissWords(how)}`,
  at,
  by,
  detail: reason.trim(),
  charge: p.key,
  how,
  qty: p.qty,
});

export const proposedAgainEvent = (p: Pick<ChargeProposal, "key" | "label">, at: string, by: string): ChargeDismissedEvent => ({
  kind: CHARGE_PROPOSED_AGAIN_EVENT,
  label: `Charge to bill proposed again: ${p.label}`,
  at,
  by,
  charge: p.key,
});

/**
 * How the proposal stands set aside, or null: the last word of the record's History counts. Storage
 * comes back by itself once its chargeable days grow beyond what was set aside - those days were
 * never looked at.
 */
export function dismissalOf(events: readonly GateEvent[], p: Pick<ChargeProposal, "key" | "qty">): ChargeDismissal | null {
  const last = lastSetAside(events, p.key);
  if (!last) return null;
  if (p.key === "storage" && p.qty > (last.qty ?? 0)) return null;
  return { how: last.how ?? "", reason: last.detail ?? "", by: last.by, at: last.at };
}

/** The charge's last set-aside that was not taken back ("proposed again"), whether the days grew since or not. */
function lastSetAside(events: readonly GateEvent[], key: string): ChargeDismissedEvent | null {
  let last: ChargeDismissedEvent | null = null;
  for (const e of events as readonly ChargeDismissedEvent[]) {
    if (e.charge !== key) continue;
    if (e.kind === CHARGE_DISMISSED_EVENT) last = e;
    else if (e.kind === CHARGE_PROPOSED_AGAIN_EVENT) last = null;
  }
  return last;
}

/** The chargeable days of storage set aside on the record and not proposed again; 0 when none. */
export const storageDaysSetAside = (events: readonly GateEvent[]): number => Math.max(0, lastSetAside(events, "storage")?.qty ?? 0);

/**
 * Review B-M3: storage set aside as "already billed" at 12 days came back the next morning as 13
 * days to add, in full, with no trace of the set-aside - one click billed 12 days twice. The
 * set-aside the days grew beyond stays on the row, and what is offered is the days since.
 */
export function setAsideBefore(events: readonly GateEvent[], p: Pick<ChargeProposal, "key" | "qty" | "unitPriceCzk">): ChargeSetAsideBefore | null {
  if (p.key !== "storage") return null;
  const last = lastSetAside(events, "storage");
  const days = Math.max(0, last?.qty ?? 0);
  if (!last || p.qty <= days) return null;
  const moreDays = p.qty - days;
  return { how: last.how ?? "", reason: last.detail ?? "", by: last.by, at: last.at, days, moreDays, moreAmountCzk: p.unitPriceCzk === null ? null : round2(moreDays * p.unitPriceCzk) };
}

/**
 * The proposal as it is added to Selling: for storage with days set aside before, only the days
 * since (said in the line's text) - unless `allDays` asks for every chargeable day.
 */
export function proposalToAdd(p: ChargeProposal, events: readonly GateEvent[], allDays = false): ChargeProposal {
  const before = allDays ? null : setAsideBefore(events, p);
  if (!before) return p;
  const text = `${p.description} — the ${before.moreDays} day${before.moreDays === 1 ? "" : "s"} since ${before.days} were set aside`;
  return { ...p, qty: before.moreDays, amountCzk: before.moreAmountCzk, description: text.length > 500 ? text.slice(0, 500) : text };
}

/** The days storage grew by since its invoice, as they are added to Selling (fault 95). */
export function daysSinceInvoice(p: ChargeProposal, days: number): ChargeProposal {
  const text = `${p.description} — the ${days} day${days === 1 ? "" : "s"} not invoiced yet`;
  return { ...p, qty: days, amountCzk: p.unitPriceCzk === null ? null : round2(days * p.unitPriceCzk), description: text.length > 500 ? text.slice(0, 500) : text };
}

/**
 * Why a set-aside is not this person's to make, or null (review minor 5): "not chargeable" on a charge
 * the tariff prices gives that money away - a manager's, as a waiver is.
 */
export const dismissDenied = (p: Pick<ChargeProposal, "label" | "amountCzk">, how: string, isManager: boolean): string | null =>
  how === "not_chargeable" && (p.amountCzk ?? 0) > 0 && !isManager ? `${p.label}: only a manager sets a priced charge aside as not chargeable — or say where it is billed already` : null;

/** Still for somebody to decide: not on Selling, not set aside, and nothing of its charge code on the job already. */
export const chargeToAdd = (c: Pick<ChargeToBill, "accepted" | "dismissed" | "sameCode">): boolean => !c.accepted && !c.dismissed && c.sameCode.length === 0;
