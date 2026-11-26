import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { isSettledGate, isSettlementNote, settlementLabel, settlementNote, settlementOf, waiverEvent, waiversOf, WAIVER_EVENT } from "../services/lineSettlement";
import { gateMovementService } from "../services/gateMovement.service";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { pragueDate } from "../services/storage";
import { storageLineToReopen } from "../services/storageSettled";

// Owl Council 2, F6: "Storage settled" and "Charges" were ticks with no reason - a waiver nobody
// approved. A tick now says invoiced (anybody, naming the invoice or the line) or waived (a manager,
// with a reason and the amount), and every waiver is on the month's list.

vi.mock("~encore/clients", async () => ({
  shipments: { shipmentUpdate: vi.fn(async () => ({})), shipmentGet: vi.fn((await import("./shipmentFakes")).getShipment) },
  invoicing: (await import("./shipmentFakes")).invoicingFake,
  auth: (await import("./authFake")).authFake([]),
}));

describe("how a money line is settled", () => {
  it("only Storage settled and Charges are settled this way", () => {
    expect(isSettledGate("Storage settled")).toBe(true);
    expect(isSettledGate("Charges")).toBe(true);
    expect(isSettledGate("B/L / release order")).toBe(false);
    expect(isSettledGate("Customs")).toBe(false);
  });

  it("a bare tick is refused: it says how", () => {
    expect(settlementOf("Charges", undefined, true)).toEqual({ refused: expect.stringMatching(/say how it is settled/) });
    expect(settlementOf("Charges", { how: "done" }, true)).toEqual({ refused: expect.stringMatching(/invoiced .* or waived/) });
  });

  it("invoiced: anybody, naming the invoice or the selling line", () => {
    expect(settlementOf("Charges", { how: "invoiced", reference: " FV2026001 " }, false)).toEqual({ settlement: { how: "invoiced", reference: "FV2026001" } });
    expect(settlementOf("Charges", { how: "invoiced", reference: " " }, false)).toEqual({ refused: expect.stringMatching(/name the invoice/) });
    expect(settlementOf("Charges", { how: "invoiced", reference: "x".repeat(101) }, false)).toEqual({ refused: expect.stringMatching(/100 characters/) });
  });

  it("waived: a manager only, with a reason and the amount", () => {
    const waive = { how: "waived", reason: "we rolled the cargo", amountCzk: 1240.456 };
    expect(settlementOf("Storage settled", waive, false)).toEqual({ denied: expect.stringMatching(/only a manager waives it/) });
    expect(settlementOf("Storage settled", waive, true)).toEqual({ settlement: { how: "waived", reason: "we rolled the cargo", amountCzk: 1240.46 } });
    expect(settlementOf("Storage settled", { ...waive, reason: "ok" }, true)).toEqual({ refused: expect.stringMatching(/at least 5 characters/) });
    expect(settlementOf("Storage settled", { how: "waived", reason: "nothing was due" }, true)).toEqual({ refused: expect.stringMatching(/amount waived in CZK/) });
    expect(settlementOf("Storage settled", { ...waive, amountCzk: -1 }, true)).toEqual({ refused: expect.stringMatching(/amount waived/) });
    // Nothing was due: 0 is an amount.
    expect(settlementOf("Storage settled", { ...waive, amountCzk: 0 }, true)).toMatchObject({ settlement: { amountCzk: 0 } });
  });

  it("is written on the line and in History; the History label still reads as a person's tick", () => {
    expect(settlementNote({ how: "invoiced", reference: "FV2026001" }, "Eva")).toBe("invoiced: FV2026001 · Eva");
    expect(settlementNote({ how: "waived", reason: "we rolled the cargo", amountCzk: 1240 }, "Max")).toBe("waived CZK 1,240 — we rolled the cargo · Max");
    expect(isSettlementNote("waived CZK 1,240 — we rolled the cargo · Max")).toBe(true);
    expect(isSettlementNote("invoiced: FV2026001 · Eva")).toBe(true);
    expect(isSettlementNote("day 12 · 7 free · 5 chargeable · est. CZK 1,100")).toBe(false);
    expect(isSettlementNote("")).toBe(false);
    expect(settlementLabel("Storage settled", { how: "invoiced", reference: "FV2026001" })).toBe("Storage settled: OK — invoiced: FV2026001");
    expect(settlementLabel("Storage settled", { how: "waived", reason: "r", amountCzk: 500 })).toBe("Storage settled: OK — waived CZK 500");
    // The storage clock never re-opens a line a person ticked (storageSettled tickedByHand reads the "<gate>:" start).
    const ticked = { kind: "releaseGate", label: settlementLabel("Storage settled", { how: "invoiced", reference: "FV1" }), at: new Date().toISOString(), by: "Eva" };
    expect(
      storageLineToReopen({ visit: "výdej", handling: "Import", impRelease: null, leftAt: null, releaseGates: [{ g: "Storage settled", s: "OK", note: "" }], events: [ticked] } as never),
    ).toBe(false);
  });
});

describe("the month's waiver list", () => {
  const at = (iso: string) => new Date(iso).toISOString();
  const waiver = (gate: string, amountCzk: number, when: string, by = "Max") => waiverEvent(gate, { how: "waived", reason: `why ${amountCzk}`, amountCzk }, at(when), by);
  const movements = [
    { id: "a", positionRef: "WCZ2026000001", gateRef: "G1", jobNumber: "CZ00000001", customer: "ACME", events: [waiver("Storage settled", 1240, "2026-11-10T09:00:00Z"), { kind: "releaseGate", label: "x", at: at("2026-11-10T09:00:00Z"), by: "Max" }] },
    { id: "b", positionRef: null, gateRef: "G2", jobNumber: null, customer: null, events: [waiver("Charges", 300.5, "2026-11-20T09:00:00Z", "Eva"), waiver("Charges", 99, "2026-10-31T10:00:00Z")] },
    // 23:30 UTC on 31 Oct is 00:30 on 1 Nov in Prague: November's.
    { id: "c", positionRef: "WCZ2026000003", gateRef: "G3", jobNumber: "", customer: "", events: [waiver("Storage settled", 10, "2026-10-31T23:30:00Z")] },
  ];

  it("lists the month's waivers newest first, by the Prague day, with the total", () => {
    const nov = waiversOf(movements, "2026-11", pragueDate);
    expect(nov.rows.map((r) => [r.ref, r.gate, r.amountCzk, r.by])).toEqual([
      ["G2", "Charges", 300.5, "Eva"],
      ["WCZ2026000001", "Storage settled", 1240, "Max"],
      ["WCZ2026000003", "Storage settled", 10, "Max"],
    ]);
    expect(nov.rows[1]).toMatchObject({ movementId: "a", jobNumber: "CZ00000001", customer: "ACME", reason: "why 1240" });
    expect(nov.totalCzk).toBe(1550.5);
    expect(waiversOf(movements, "2026-10", pragueDate)).toMatchObject({ rows: [{ ref: "G2", amountCzk: 99 }], totalCzk: 99 });
    expect(waiversOf(movements, "2026-09", pragueDate)).toEqual({ rows: [], totalCzk: 0 });
  });
});

describe("ticking a money line (database)", () => {
  const user = randomUUID();
  // An outbound record whose money lines wait (some are born OK: nothing was due yet).
  const outbound = async (c: string) => {
    const m = await gateMovementService.create(c, user, { gateRef: `W${randomUUID().slice(0, 8)}`, visit: "výdej", handling: "Import", operationType: "FCL stripping", mrn: "26CZ00000000000011" });
    await gateMovementRepository.update(m.id, c, { releaseGates: m.releaseGates.map((g) => (isSettledGate(g.g) ? { ...g, s: "Pending" as const, note: "" } : g)) });
    return m;
  };
  const line = (m: { releaseGates: { g: string; s: string; note?: string }[] }, gate: string) => m.releaseGates.find((g) => g.g === gate);

  it("a bare tick is refused; back to Pending needs nothing", async () => {
    const c = randomUUID();
    const m = await outbound(c);
    await expect(gateMovementService.setReleaseGate(m.id, c, user, "Charges", true)).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringMatching(/say how it is settled/) });
    const ok = await gateMovementService.setReleaseGate(m.id, c, user, "Charges", true, { how: "invoiced", reference: "FV2026001" });
    expect(line(ok, "Charges")).toMatchObject({ s: "OK", note: expect.stringMatching(/^invoiced: FV2026001/) });
    expect(ok.events.at(-1)).toMatchObject({ kind: "releaseGate", label: "Charges: OK — invoiced: FV2026001" });
    const back = await gateMovementService.setReleaseGate(m.id, c, user, "Charges", false);
    // What the line said is no longer true once it is Pending again.
    expect(line(back, "Charges")).toMatchObject({ s: "Pending", note: "" });
  });

  it("a waiver is a manager's, and lands on the month's list", async () => {
    const c = randomUUID();
    const m = await outbound(c);
    const waive = { how: "waived", reason: "we rolled the cargo", amountCzk: 1240 };
    await expect(gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", true, waive, "user")).rejects.toMatchObject({ code: "permission_denied" });
    const done = await gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", true, waive, "manager");
    expect(line(done, "Storage settled")).toMatchObject({ s: "OK", note: expect.stringMatching(/^waived CZK 1,240 — we rolled the cargo.* · not started/) });
    expect(done.events.map((e) => e.kind).slice(-2)).toEqual(["releaseGate", WAIVER_EVENT]);
    const found = await gateMovementRepository.withEventKind(c, WAIVER_EVENT);
    expect(found.map((r) => r.id)).toEqual([m.id]);
    expect(waiversOf(found, pragueDate(new Date()).slice(0, 7), pragueDate)).toMatchObject({ rows: [{ movementId: m.id, gate: "Storage settled", amountCzk: 1240, reason: "we rolled the cargo" }], totalCzk: 1240 });
    // Another company's list has none of it.
    expect(await gateMovementRepository.withEventKind(randomUUID(), WAIVER_EVENT)).toEqual([]);
  });
});
