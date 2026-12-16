import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Pure: the gate record as its reader is shown it, and the prepayment stop as a warehouse account is told it.
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({ invoicing: {}, shipments: {}, customers: {} }));

import type { GateMovementItem } from "../interfaces/gate.interfaces";
import { answerFor, eventWithoutMoney, gateItemFor, storageDaysNote } from "./readerView";
import { gateOverrideEvent, gateReleaseStop, HELD_FOR_PAYMENT, HELD_UNCHECKED } from "./releasePayment";
import { settlementLabel, settlementNote, waiverEvent } from "./lineSettlement";

const asker = "user-eva";
const at = "2026-12-01T09:00:00.000Z";
const storage = { started: true, startDate: "2026-11-20", startSource: "receipt", stopped: false, stopDate: "", daysInWarehouse: 12, freeDays: 7, freeDaysLeft: 0, lastFreeDay: "2026-11-26", chargeableDays: 5, wm: 2.4, dailyCzk: 120, estimatedCzk: 600, state: "Chargeable" };

/** A record whose History and money lines speak of money: a release on unpaid prepayment, a waiver, invoices, a charge accepted. */
function record(): GateMovementItem {
  const unpaid = gateOverrideEvent({ reason: "paid by phone, 48 250 CZK", invoices: [{ number: "FV2026001", leftToPay: 48_250, currency: "CZK" }], checked: true }, at, "Max");
  return {
    id: "m1",
    storage,
    releaseGates: [
      { g: "B/L / release order", s: "OK", note: "telex release 20.11.2026 (Shipments)" },
      { g: "Charges", s: "OK", note: settlementNote({ how: "invoiced", reference: "FV2026002" }, "Eva") },
      { g: "Storage settled", s: "OK", note: `${settlementNote({ how: "waived", reason: "agreed with sales", amountCzk: 500 }, "Max")} · day 12 · 7 free · 5 chargeable · est. CZK 600` },
    ],
    events: [
      { kind: "positionReceived", label: "Received", at, by: "Eva", receipt: { pieces: 6, condition: "Good", location: "A-01" } },
      { kind: "releaseGate", label: settlementLabel("Charges", { how: "invoiced", reference: "FV2026002" }), at, by: "Eva" },
      { kind: "releaseGate", label: settlementLabel("Storage settled", { how: "waived", reason: "agreed with sales", amountCzk: 500 }), at, by: "Max", detail: "agreed with sales", days: 5 },
      waiverEvent("Storage settled", { how: "waived", reason: "agreed with sales", amountCzk: 500 }, at, "Max"),
      { kind: "releaseGate", label: "Storage settled: back to Pending", at, by: "Max", detail: "waiver of CZK 500 taken back" },
      { kind: "chargeAccepted", label: "Charge to bill accepted: Stripping — CZK 1,240 on the job's Selling", at, by: "Jana" },
      unpaid,
    ],
    overrideRequest: { by: "Eva Malá", byUserId: asker, askedByMe: false, at, reason: "telex confirmed by phone", lines: ["B/L / release order"] },
  } as unknown as GateMovementItem;
}

describe("a gate record as a warehouse account reads it (Test Council S4-Q1)", () => {
  const seen = gateItemFor(record(), { userId: "hand-1", role: "warehouse" });

  it("carries no storage charge, no invoice and no amount - anywhere", () => {
    expect(seen.storage).toMatchObject({ dailyCzk: 0, estimatedCzk: 0, chargeableDays: 5, daysInWarehouse: 12, state: "Chargeable" });
    const text = JSON.stringify(seen);
    for (const money of ["CZK", "FV2026", "48,250", "48 250", "600", "1,240", "waived CZK"]) expect(text, money).not.toContain(money);
  });

  it("still says whether each money line is clear, and the storage days", () => {
    expect(seen.releaseGates).toEqual([
      { g: "B/L / release order", s: "OK", note: "telex release 20.11.2026 (Shipments)" },
      { g: "Charges", s: "OK", note: "" },
      { g: "Storage settled", s: "OK", note: "day 12 · 7 free · 5 chargeable" },
    ]);
  });

  it("keeps every History line, saying what happened without the money", () => {
    expect(seen.events.map((e) => e.label)).toEqual([
      "Received",
      "Charges: OK",
      "Storage settled: OK",
      "Storage settled waived by a manager",
      "Storage settled: back to Pending",
      "Charge to bill accepted",
      "WH release on prepayment — let through by a manager",
    ]);
    // A line about anything else keeps what it carries (the receipt's count, read by the floor).
    expect(seen.events[0]).toMatchObject({ receipt: { pieces: 6, location: "A-01" } });
    expect(seen.events[3]).toEqual({ kind: "releaseLineWaived", label: "Storage settled waived by a manager", at, by: "Max" });
  });

  it("is the whole record for everybody else, money and all", () => {
    for (const role of ["user", "manager", "admin", "superadmin"]) {
      const full = gateItemFor(record(), { userId: "someone", role });
      expect(full.storage.estimatedCzk, role).toBe(600);
      expect(full.events, role).toEqual(record().events);
      expect(full.releaseGates, role).toEqual(record().releaseGates);
    }
  });

  it("words the storage days as the line's own note does, without the charge", () => {
    expect(storageDaysNote({ started: false, freeDays: 7, daysInWarehouse: 0, freeDaysLeft: 7, chargeableDays: 0 })).toBe("not started · 7 free days");
    expect(storageDaysNote({ started: true, freeDays: 7, daysInWarehouse: 6, freeDaysLeft: 1, chargeableDays: 0 })).toBe("day 6 · 7 free · 1 free day left");
    expect(eventWithoutMoney({ kind: "releaseGate", label: "Customs: OK", at, by: "Eva", detail: "cleared" })).toEqual({ kind: "releaseGate", label: "Customs: OK", at, by: "Eva", detail: "cleared" });
  });
});

describe("a two-person override as its reader is shown it (review of Test Council system-26)", () => {
  it("tells the one who asked that it is theirs - nobody else", () => {
    expect(gateItemFor(record(), { userId: asker, role: "manager" }).overrideRequest).toMatchObject({ askedByMe: true, by: "Eva Malá" });
    expect(gateItemFor(record(), { userId: "user-petr", role: "manager" }).overrideRequest?.askedByMe).toBe(false);
    expect(gateItemFor(record(), { userId: "", role: "manager" }).overrideRequest?.askedByMe).toBe(false);
    expect(gateItemFor({ ...record(), overrideRequest: null }, { userId: asker, role: "manager" }).overrideRequest).toBeNull();
  });
});

describe("an answer of the module as its reader reads it", () => {
  const reader = { userId: asker, role: "warehouse" };

  it("is each gate record it carries - one, or a list - and the rest as it is", () => {
    const one = answerFor({ movement: record(), outcome: "stamped", notice: "" }, reader) as { movement: GateMovementItem; outcome: string };
    expect(one.outcome).toBe("stamped");
    expect(one.movement.storage.estimatedCzk).toBe(0);
    expect(one.movement.overrideRequest?.askedByMe).toBe(true);
    const list = answerFor({ movements: [record(), record()] }, reader) as { movements: GateMovementItem[] };
    expect(list.movements.map((m) => m.storage.estimatedCzk)).toEqual([0, 0]);
    expect(answerFor({ movements: [] }, reader)).toEqual({ movements: [] });
  });

  it("is what the module's guard answers every call of its own endpoints with", () => {
    const service = readFileSync(join(__dirname, "../encore.service.ts"), "utf8");
    expect(service).toMatch(/const resp = await next\(req\);\s*(\/\/.*\s*)*if \(auth\) resp\.payload = answerFor\(resp\.payload, \{ userId: auth\.userID, role: auth\.role \}\);\s*return resp;/);
  });

  // Deny by default: an endpoint added later may answer a gate record under any key, inside a list or
  // inside another object. Each one is still read as its reader reads it, so the money never reaches the floor.
  it("is each gate record under any key, at any depth, in lists too", () => {
    const answer = answerFor({ position: { gate: record() }, items: [{ row: record() }], batch: { movements: [record()] }, total: 3 }, reader) as {
      position: { gate: GateMovementItem };
      items: { row: GateMovementItem }[];
      batch: { movements: GateMovementItem[] };
      total: number;
    };
    expect(answer.position.gate.storage.estimatedCzk).toBe(0);
    expect(answer.items[0].row.storage.estimatedCzk).toBe(0);
    expect(answer.batch.movements[0].storage.estimatedCzk).toBe(0);
    expect(answer.position.gate.overrideRequest?.askedByMe).toBe(true);
    expect(answer.total).toBe(3);
    for (const money of ["CZK", "FV2026", "48,250", "1,240"]) expect(JSON.stringify(answer), money).not.toContain(money);
  });

  it("leaves what is not a plain object or list as it is", () => {
    const when = new Date(at);
    const answer = answerFor({ when, movement: record() }, reader) as { when: Date };
    expect(answer.when).toBe(when);
  });

  it("leaves an answer with no gate record alone", () => {
    const container = { container: { id: "c1", houses: [] } };
    expect(answerFor(container, reader)).toBe(container);
    expect(answerFor(undefined, reader)).toBeUndefined();
    expect(answerFor({ result: "match", tries: 0 }, reader)).toEqual({ result: "match", tries: 0 });
  });
});

describe("the prepayment stop as a warehouse account is told it", () => {
  const unpaid = { prepaymentUnpaid: true, unpaid: [{ number: "FV2026001", leftToPay: 48_250, currency: "CZK" }] };

  it("is held for payment, ask a manager - no invoice, no amount, no storage", () => {
    expect(gateReleaseStop(unpaid, "warehouse", undefined, "notAsked", "day 12 · est. CZK 600")).toEqual({ refusal: HELD_FOR_PAYMENT });
    expect(gateReleaseStop({ ...unpaid, unpaid: [], nothingPriced: true }, "warehouse", "a reason")).toEqual({ refusal: HELD_FOR_PAYMENT });
    expect(gateReleaseStop(null, "warehouse", undefined, "noCustomer")).toEqual({ refusal: HELD_UNCHECKED });
    expect(HELD_FOR_PAYMENT).not.toMatch(/\d/);
    expect(HELD_UNCHECKED).not.toMatch(/\d/);
    // Still in the words the screens tell a stop by (web lib/paymentWarnings releaseStopOf).
    expect(HELD_FOR_PAYMENT).toContain("the job is on prepayment and not ");
    expect(HELD_UNCHECKED.startsWith("Whether the job is paid could not be checked")).toBe(true);
  });

  it("is as before for a plain user, and lets a paid job go for a warehouse account too", () => {
    expect(gateReleaseStop(unpaid, "user", undefined)).toEqual({ refusal: expect.stringContaining("FV2026001 (48,250.00 CZK left to pay)") });
    expect(gateReleaseStop({ prepaymentUnpaid: false, unpaid: [] }, "warehouse", undefined)).toEqual({ override: null });
  });
});
