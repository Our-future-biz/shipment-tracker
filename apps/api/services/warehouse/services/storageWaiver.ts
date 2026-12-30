import type { GateEvent } from "../schemas/gateMovement.schema";
import { backToPendingLabel, WAIVER_EVENT, type SettledTickEvent, type WaiverEvent } from "./lineSettlement";
import { STORAGE_SETTLED_GATE } from "./storageSettled";

// Storage a manager waived at the gate ("Storage settled: waived CZK 480"), as "Charges to bill" reads
// it. The card never asked: it offered the waived days in full, and one click on "Add to Selling" billed
// the customer for what was given away (mock test of system-31). The waiver is money for the days up to
// its tick: what it leaves of those days, and every day after them, is still to bill. Pure.

/** The storage waivers standing on a gate record: made since a person last set the line back to Pending. */
export interface StorageWaiver {
  /** What is waived in all, in CZK. */
  amountCzk: number;
  /** The chargeable days the last one was given at; null on one from before the tick kept them. */
  days: number | null;
  /** Of the last one. */
  reason: string;
  by: string;
  at: string;
  /** What the ones before the last came to in CZK, and when the first was given: a line added since was priced less them. */
  earlierCzk: number;
  firstAt: string;
}

export function standingStorageWaiver(events: readonly GateEvent[]): StorageWaiver | null {
  const waivers: Omit<StorageWaiver, "earlierCzk" | "firstAt">[] = [];
  let tick: SettledTickEvent | undefined;
  for (const e of events as readonly (WaiverEvent & SettledTickEvent)[]) {
    if (e.kind === "releaseGate" && e.label === backToPendingLabel(STORAGE_SETTLED_GATE)) waivers.length = 0;
    else if (e.kind === "releaseGate" && e.label.startsWith(`${STORAGE_SETTLED_GATE}: OK`)) tick = e;
    // The tick is logged just before its waiver, at the same moment.
    else if (e.kind === WAIVER_EVENT && e.gate === STORAGE_SETTLED_GATE) waivers.push({ amountCzk: e.amountCzk ?? 0, days: tick?.at === e.at ? (tick.days ?? null) : null, reason: e.detail ?? "", by: e.by, at: e.at });
  }
  const last = waivers.at(-1);
  const amountCzk = round2(waivers.reduce((sum, w) => sum + w.amountCzk, 0));
  // "0 when nothing was due": nothing was given away.
  return last && amountCzk > 0 ? { ...last, amountCzk, earlierCzk: round2(amountCzk - last.amountCzk), firstAt: waivers[0]!.at } : null;
}

/** What a storage waiver leaves of the record's storage. */
export interface StorageAfterWaiver {
  /** The chargeable days the waiver was given at. */
  days: number;
  /** The days still to bill, and what they come to; both 0 when nothing is left. */
  leftDays: number;
  leftCzk: number;
  /** What the job's Selling bills of the waived money: the line was there before the waiver. */
  onSellingCzk: number;
}

/** Less than a crown is the rounding of the storage estimate the waiver starts from, not money left to bill. */
const ROUNDING_CZK = 1;
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * `storage`: the chargeable days now and the tariff a day. `asideDays`: the days a person set aside as
 * billed elsewhere or not chargeable. `lines`: the record's storage lines on the job's Selling - one
 * added before the waiver bills days up to it, one added after bills what the waiver left. A line that
 * bills its days below the tariff gave that money back already: one added after an earlier waiver bills
 * what that one left, and one added before was lowered since. A line in another currency is taken at the tariff.
 */
export function storageAfterWaiver(
  waiver: StorageWaiver,
  storage: { days: number; dailyCzk: number },
  asideDays: number,
  lines: readonly { qty: number; amount: number; addedAt: string; currency?: string }[],
): StorageAfterWaiver {
  const { days: now, dailyCzk } = storage;
  const waivedAt = Math.min(now, waiver.days ?? Math.ceil(round2(waiver.amountCzk / dailyCzk)));
  const isBefore = (l: { addedAt: string }) => Date.parse(l.addedAt) <= Date.parse(waiver.at);
  const before = lines.filter(isBefore);
  const after = lines.filter((l) => !isBefore(l));
  const qty = (of: typeof before) => of.reduce((sum, l) => sum + l.qty, 0);
  const covered = Math.min(now, asideDays + qty(before));
  // Up to the waiver: the days nothing else covers, less what was waived.
  const openDays = Math.max(0, waivedAt - covered);
  const billed = (of: typeof before) => of.reduce((sum, l) => sum + (!l.currency || l.currency === "CZK" ? l.amount : l.qty * dailyCzk), 0);
  const givenBack = (of: typeof before) => Math.max(0, qty(of) * dailyCzk - billed(of));
  const earlier = Math.min(waiver.earlierCzk, givenBack(before.filter((l) => Date.parse(l.addedAt) > Date.parse(waiver.firstAt))));
  const rest = openDays * dailyCzk - (waiver.amountCzk - earlier);
  const kept = rest >= ROUNDING_CZK ? rest : 0;
  const sinceDays = Math.max(0, now - Math.max(waivedAt, covered));
  const dueDays = (kept ? openDays : 0) + sinceDays;
  const leftDays = Math.max(0, round2(dueDays - qty(after)));
  // The waived money no open day takes: on the lines from before, less what they gave back already.
  const over = -rest - (givenBack(before) - earlier);
  const beyond = before.length && over >= ROUNDING_CZK ? Math.min(over, billed(before)) : 0;
  return {
    days: waivedAt,
    leftDays,
    // The newest days come last: once a line bills some of what was left, the others are at the tariff.
    leftCzk: round2(after.length ? leftDays * dailyCzk : kept + sinceDays * dailyCzk),
    onSellingCzk: round2(beyond),
  };
}
