// A gate record as the person reading it is shown it (review of Test Council system-26). The services build one
// gate record for everybody; what depends on who reads it is worked out here, for every answer of the module's
// own endpoints, by its guard (encore.service) - so an endpoint added later answers the same way:
//   - the two-person override: whether the reader is the one who asked (`askedByMe`) - they cannot confirm their
//     own request, and they may take it back as a manager may;
//   - a warehouse account reads no money (Test Council S4-Q1; Settings → Users: "no prices, invoices or money
//     lines"): the floor's own endpoints answered it the whole record - the storage charge, the notes of the
//     money lines ("est. CZK 1,240", "invoiced: FV2026001", "waived CZK 500") and History lines naming invoices
//     and amounts (a release let through on prepayment, a waiver, a charge accepted on the job's Selling).
// Pure.

import type { GateEvent, GateMovementItem, GateReleaseLine, GateStorageInfo } from "../interfaces/gate.interfaces";
import { WAREHOUSE_ROLE } from "../../../lib/warehouseRole";
import { backToPendingLabel, SETTLED_GATES, WAIVER_EVENT } from "./lineSettlement";
import { CHARGE_ACCEPTED_EVENT, CHARGE_DISMISSED_EVENT, CHARGE_PROPOSED_AGAIN_EVENT } from "./chargesToBill";
import { PAYMENT_OVERRIDE_EVENT } from "./releasePayment";
import { STORAGE_SETTLED_GATE } from "./storageSettled";

/** Who reads an answer: the signed-in user and their role. */
export interface Reader {
  userId: string;
  role: string;
}

/** History lines about money, as a warehouse account reads them: what happened, without invoices or amounts. */
const MONEY_LINES: Record<string, (e: GateEvent & { gate?: string }) => string> = {
  [PAYMENT_OVERRIDE_EVENT]: () => "WH release on prepayment — let through by a manager",
  [WAIVER_EVENT]: (e) => `${e.gate ?? "A money line"} waived by a manager`,
  [CHARGE_ACCEPTED_EVENT]: () => "Charge to bill accepted",
  [CHARGE_DISMISSED_EVENT]: () => "Charge to bill set aside",
  [CHARGE_PROPOSED_AGAIN_EVENT]: () => "Charge to bill proposed again",
};

/** The storage clock in days only: the "Storage settled" line's note without the charge (services/storage storageNote). */
export function storageDaysNote(s: Pick<GateStorageInfo, "started" | "daysInWarehouse" | "freeDays" | "freeDaysLeft" | "chargeableDays">): string {
  if (!s.started) return `not started · ${s.freeDays} free days`;
  const head = `day ${s.daysInWarehouse} · ${s.freeDays} free`;
  if (s.chargeableDays > 0) return `${head} · ${s.chargeableDays} chargeable`;
  return `${head} · ${s.freeDaysLeft} free day${s.freeDaysLeft === 1 ? "" : "s"} left`;
}

/** A History line as a warehouse account reads it: a line about money keeps what happened, never an invoice or an amount. */
export function eventWithoutMoney(e: GateEvent): GateEvent {
  const { kind, at, by, requestId } = e;
  const plain = { kind, at, by, ...(requestId ? { requestId } : {}) };
  const words = MONEY_LINES[kind];
  if (words) return { ...plain, label: words(e as GateEvent & { gate?: string }) };
  // A money line ticked or set back by hand: "Storage settled: OK — invoiced: FV2026001", with the waiver's reason or amount.
  const gate = kind === "releaseGate" ? SETTLED_GATES.find((g) => e.label.startsWith(`${g}:`)) : undefined;
  if (gate) return { ...plain, label: e.label.startsWith(`${gate}: OK`) ? `${gate}: OK` : backToPendingLabel(gate) };
  return e;
}

/** A release line as a warehouse account reads it: a money line says only whether it is clear (and the storage days). */
function lineWithoutMoney(line: GateReleaseLine, storage: GateStorageInfo): GateReleaseLine {
  if (!SETTLED_GATES.includes(line.g)) return line;
  return { ...line, note: line.g === STORAGE_SETTLED_GATE ? storageDaysNote(storage) : "" };
}

/** One gate record as `reader` reads it. */
export function gateItemFor(m: GateMovementItem, reader: Reader): GateMovementItem {
  const request = m.overrideRequest ? { ...m.overrideRequest, askedByMe: !!reader.userId && m.overrideRequest.byUserId === reader.userId } : null;
  if (reader.role !== WAREHOUSE_ROLE) return { ...m, overrideRequest: request };
  return {
    ...m,
    overrideRequest: request,
    storage: { ...m.storage, dailyCzk: 0, estimatedCzk: 0 },
    releaseGates: m.releaseGates.map((line) => lineWithoutMoney(line, m.storage)),
    events: m.events.map(eventWithoutMoney),
  };
}

/** Whether a value of an answer is a gate record (what toItem builds). */
const isGateItem = (v: unknown): v is GateMovementItem =>
  !!v && typeof v === "object" && Array.isArray((v as GateMovementItem).releaseGates) && Array.isArray((v as GateMovementItem).events) && typeof (v as GateMovementItem).storage === "object";

const isPlainObject = (v: unknown): v is Record<string, unknown> => {
  if (!v || typeof v !== "object") return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

/**
 * An answer of one of the module's endpoints as `reader` reads it: every gate record it carries is `reader`'s
 * (gateItemFor) - under any key, at any depth, in lists too - so an endpoint added later can't hand the floor a
 * record with its money by naming it differently. Only plain objects and lists are walked; anything else, and an
 * answer with no gate record, comes back as it is (the same object).
 */
export function answerFor(payload: unknown, reader: Reader): unknown {
  if (isGateItem(payload)) return gateItemFor(payload, reader);
  if (Array.isArray(payload)) {
    const read = payload.map((v) => answerFor(v, reader));
    return read.some((v, i) => v !== payload[i]) ? read : payload;
  }
  if (!isPlainObject(payload)) return payload;
  let changed = false;
  const read: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    read[key] = answerFor(value, reader);
    if (read[key] !== value) changed = true;
  }
  return changed ? read : payload;
}
