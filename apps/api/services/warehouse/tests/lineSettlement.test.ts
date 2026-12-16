import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isSettledGate, isSettlementNote, settlementLabel, settlementNote, settlementOf, waiverEvent, waiversOf, WAIVER_EVENT } from "../services/lineSettlement";
import { gateMovementService } from "../services/gateMovement.service";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { addDays, pragueDate, pragueDayStart } from "../services/storage";
import { managersListsService } from "../services/managersLists.service";
import { storageLineToReopen } from "../services/storageSettled";
import { reopenChargeableStorage } from "../services/storageSettled.service";
import { warehouseImportService } from "../services/warehouseImport.service";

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
    expect(waiversOf(movements, "2026-09", pragueDate)).toEqual({ rows: [], totalCzk: 0, standing: 0 });
  });
});

describe("ticking a money line (database)", () => {
  const user = randomUUID();
  // The service counts the storage days, and the waivers' month, by its own clock; the received day and the month asked
  // below are the test's. Pinned to the middle of today's Prague day, the two never fall on two sides of a midnight
  // (review of fix step 4: 6 chargeable days, not 5, across it - and the month's list empty across a month's end).
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    vi.setSystemTime(new Date(`${pragueDate(new Date())}T10:00:00.000Z`));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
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

  // Review of fix step 4: the month's list read every record ever waived, its whole history, on each load.
  it("the month's waiver list reads only the records changed since the month began", async () => {
    const c = randomUUID();
    const now = new Date();
    const thisMonth = pragueDate(now).slice(0, 7);
    vi.setSystemTime(new Date(now.getTime() - 40 * 86_400_000));
    const thenMonth = pragueDate(new Date()).slice(0, 7);
    const m = await outbound(c);
    await gateMovementService.setReleaseGate(m.id, c, user, "Charges", true, { how: "waived", reason: "we rolled the cargo", amountCzk: 300 }, "manager");
    vi.setSystemTime(now);
    expect(await gateMovementRepository.withEventKind(c, WAIVER_EVENT, pragueDayStart(`${thisMonth}-01`))).toEqual([]);
    expect(await managersListsService.waivers(c, thisMonth)).toMatchObject({ month: thisMonth, rows: [], totalCzk: 0 });
    expect(await managersListsService.waivers(c, thenMonth)).toMatchObject({ month: thenMonth, rows: [{ movementId: m.id, gate: "Charges", amountCzk: 300 }], totalCzk: 300 });
  });

  // Test Council S4-04: anybody set a waived line back to Pending, and the list kept counting the waiver.
  it("a waiver is taken back by a manager only; corrected, the month's list counts what it was corrected to", async () => {
    const c = randomUUID();
    const m = await outbound(c);
    await gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", true, { how: "waived", reason: "we rolled the cargo", amountCzk: 1240 }, "manager");
    await expect(gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", false, undefined, "user")).rejects.toMatchObject({
      code: "permission_denied",
      message: "Storage settled was waived by a manager — only a manager takes the waiver back",
    });
    await gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", false, undefined, "manager");
    await gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", true, { how: "waived", reason: "we rolled the cargo", amountCzk: 124 }, "admin");
    const list = waiversOf(await gateMovementRepository.withEventKind(c, WAIVER_EVENT), pragueDate(new Date()).slice(0, 7), pragueDate);
    expect(list.rows.map((r) => [r.amountCzk, r.takenBack]).sort()).toEqual([
      [124, false],
      [1240, true],
    ]);
    expect(list).toMatchObject({ totalCzk: 124, standing: 1 });
    // An invoiced line is anybody's to set back, as before.
    await gateMovementService.setReleaseGate(m.id, c, user, "Charges", true, { how: "invoiced", reference: "FV2026001" });
    expect(line(await gateMovementService.setReleaseGate(m.id, c, user, "Charges", false, undefined, "user"), "Charges")).toMatchObject({ s: "Pending" });
  });

  // Test Council S4-06 / S4-Q2: "nothing due" within free time; the tick remembers the days it settled.
  it("Storage settled takes \"nothing due\" while no day is chargeable, and its tick keeps the chargeable days", async () => {
    const c = randomUUID();
    const m = await outbound(c);
    await expect(gateMovementService.setReleaseGate(m.id, c, user, "Charges", true, { how: "nothing_due" })).rejects.toMatchObject({ code: "invalid_argument" });
    const done = await gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", true, { how: "nothing_due" }, "user");
    expect(line(done, "Storage settled")).toMatchObject({ s: "OK", note: expect.stringMatching(/^nothing due: within free time/) });
    expect(done.events.at(-1)).toMatchObject({ kind: "releaseGate", label: "Storage settled: OK — nothing due (within free time)", days: 0 });
    // Not on the waiver list: nothing was given away.
    expect(await gateMovementRepository.withEventKind(c, WAIVER_EVENT)).toEqual([]);

    // Twelve days in: five chargeable. "Nothing due" is no longer true; "invoiced" keeps the five days.
    await gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", false);
    await gateMovementRepository.update(m.id, c, { loadInDate: addDays(pragueDate(new Date()), -11), measureCbm: 10, weightKg: 1000, status: "In Warehouse" });
    await expect(gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", true, { how: "nothing_due" })).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringMatching(/5 chargeable days are due/) });
    const invoiced = await gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", true, { how: "invoiced", reference: "FV2026002" });
    expect(invoiced.events.at(-1)).toMatchObject({ label: "Storage settled: OK — invoiced: FV2026002", days: 5 });
    // The Charges line has no storage clock: its tick keeps no days.
    const charges = await gateMovementService.setReleaseGate(m.id, c, user, "Charges", true, { how: "invoiced", reference: "FV2026002" });
    expect(charges.events.at(-1)).not.toHaveProperty("days");
  });

  // Test Council S4-Q2 (b): "invoiced" names a selling line of the job, read from Invoicing.
  it("\"invoiced\" on a selling line picked from the job's list is checked against the job", async () => {
    const c = randomUUID();
    const shipmentId = randomUUID();
    const { invoicing } = await import("~encore/clients");
    const sellingId = randomUUID();
    const list = vi.fn(async () => ({ lines: [], others: [{ sellingId, category: "cfs_storage", description: "Storage Oct", amount: 900, currency: "CZK" }] }));
    (invoicing as unknown as Record<string, unknown>)._internalWarehouseChargeList = list;
    // A record without a job has no line to pick.
    const loose = await outbound(c);
    await expect(gateMovementService.setReleaseGate(loose.id, c, user, "Charges", true, { how: "invoiced", sellingId })).rejects.toMatchObject({ code: "failed_precondition" });
    // A position of the job, its money lines waiting.
    const [imported] = await warehouseImportService.importShipments(c, user, [shipmentId]);
    const m = await gateMovementService.get(imported!.movementId!, c);
    await gateMovementRepository.update(m.id, c, { releaseGates: m.releaseGates.map((g) => (isSettledGate(g.g) ? { ...g, s: "Pending" as const, note: "" } : g)) });
    await expect(gateMovementService.setReleaseGate(m.id, c, user, "Charges", true, { how: "invoiced", sellingId: randomUUID() })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/not on the job any more/) });
    const done = await gateMovementService.setReleaseGate(m.id, c, user, "Charges", true, { how: "invoiced", sellingId });
    expect(list).toHaveBeenCalledWith({ shipmentId });
    expect(line(done, "Charges")).toMatchObject({ s: "OK", note: expect.stringMatching(/^invoiced: Storage Oct — 900 CZK/) });
  });

  // Review of fix step 4, B-M2: after the storage clock set a waived line back, the first waiver was out of reach.
  it("a waiver standing on a line the clock set back is taken back by a manager, and leaves the month's list", async () => {
    const c = randomUUID();
    const m = await outbound(c);
    // Twelve days in: five chargeable.
    await gateMovementRepository.update(m.id, c, { loadInDate: addDays(pragueDate(new Date()), -11), measureCbm: 10, weightKg: 1000, status: "In Warehouse" });
    await gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", true, { how: "waived", reason: "we rolled the cargo", amountCzk: 1100 }, "manager");
    // Three days on, the clock sets the line back: the note says what was waived.
    expect(await reopenChargeableStorage(c, new Date(Date.now() + 3 * 86_400_000))).toBe(1);
    const grown = await gateMovementService.get(m.id, c);
    expect(line(grown, "Storage settled")).toMatchObject({ s: "Pending", note: expect.stringMatching(/^storage grew to 8 chargeable days — 5 settled \(waived CZK 1,100 — we rolled the cargo/) });
    const month = pragueDate(new Date()).slice(0, 7);
    expect(waiversOf(await gateMovementRepository.withEventKind(c, WAIVER_EVENT), month, pragueDate)).toMatchObject({ totalCzk: 1100, standing: 1 });
    // The line is Pending already: "back to Pending" is still how the waiver is taken back - a manager's.
    await expect(gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", false, undefined, "user")).rejects.toMatchObject({ code: "permission_denied" });
    const back = await gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", false, undefined, "manager");
    expect(back.events.at(-1)).toMatchObject({ kind: "releaseGate", label: "Storage settled: back to Pending", detail: "waiver of CZK 1,100 taken back" });
    expect(waiversOf(await gateMovementRepository.withEventKind(c, WAIVER_EVENT), month, pragueDate)).toMatchObject({ totalCzk: 0, standing: 0, rows: [{ amountCzk: 1100, takenBack: true }] });
    // Nothing stands any more: asked again, nothing is written.
    const again = await gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", false, undefined, "manager");
    expect(again.events).toHaveLength(back.events.length);
  });

  // Review of fix step 4, B-M5: "invoiced: ok" passed; a picked storage line settled more days than it bills.
  it("\"invoiced\" on a job with selling lines needs a picked line, and its own storage line settles the days it bills", async () => {
    const c = randomUUID();
    const shipmentId = randomUUID();
    const { invoicing } = await import("~encore/clients");
    const [imported] = await warehouseImportService.importShipments(c, user, [shipmentId]);
    const m = await gateMovementService.get(imported!.movementId!, c);
    await gateMovementRepository.update(m.id, c, {
      releaseGates: m.releaseGates.map((g) => (isSettledGate(g.g) ? { ...g, s: "Pending" as const, note: "" } : g)),
      loadInDate: addDays(pragueDate(new Date()), -11),
      measureCbm: 10,
      weightKg: 1000,
      status: "In Warehouse",
    });
    const sellingId = randomUUID();
    const storageLine = (qty: number) => ({ ref: `warehouse:${m.id}:storage`, sellingId, description: "Warehouse storage", qty, unitPrice: 220, amount: qty * 220, currency: "CZK", invoice: true, addedAt: new Date().toISOString() });
    let qty = 3;
    (invoicing as unknown as Record<string, unknown>)._internalWarehouseChargeList = vi.fn(async () => ({ lines: [storageLine(qty)], others: [] }));

    // A typed word is not taken from a user; a manager may still type an invoice made outside the job's lines.
    await expect(gateMovementService.setReleaseGate(m.id, c, user, "Charges", true, { how: "invoiced", reference: "ok" }, "user")).rejects.toMatchObject({
      code: "invalid_argument",
      message: "Charges: pick the selling line of the job it is on — a typed invoice number is taken from a manager only",
    });
    expect(line(await gateMovementService.setReleaseGate(m.id, c, user, "Charges", true, { how: "invoiced", reference: "FV2026009" }, "manager"), "Charges")).toMatchObject({ s: "OK" });

    // The storage line bills 3 days, the clock shows 5: the tick is refused, saying so.
    await expect(gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", true, { how: "invoiced", sellingId }, "user")).rejects.toMatchObject({
      code: "failed_precondition",
      message: expect.stringMatching(/the storage line covers 3 chargeable days, the clock shows 5 — change the line on Costs Breakdown to take in the 2 days since/),
    });
    // Changed to all five days: taken, and the tick remembers the line's days.
    qty = 5;
    const done = await gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", true, { how: "invoiced", sellingId }, "user");
    expect(line(done, "Storage settled")).toMatchObject({ s: "OK", note: expect.stringMatching(/^invoiced: Warehouse storage — 1,100 CZK/) });
    expect(done.events.at(-1)).toMatchObject({ kind: "releaseGate", days: 5 });

    // Invoicing not answering: a picked line is refused in our words; a typed number is taken as before.
    (invoicing as unknown as Record<string, unknown>)._internalWarehouseChargeList = vi.fn(async () => {
      throw new Error("down");
    });
    await gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", false);
    await expect(gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", true, { how: "invoiced", sellingId }, "user")).rejects.toMatchObject({
      code: "unavailable",
      message: "Invoicing could not be asked which lines the job has — try again in a moment",
    });
    expect(line(await gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", true, { how: "invoiced", reference: "FV2026010" }, "user"), "Storage settled")).toMatchObject({ s: "OK" });
  });

  // Review of fix step 4: the covered-days check read only the record's own storage line, so another gate record's
  // storage line of the same job settled this one.
  it("a money line is not settled by a line the warehouse added for another gate record of the job", async () => {
    const c = randomUUID();
    const shipmentId = randomUUID();
    const { invoicing } = await import("~encore/clients");
    const [imported] = await warehouseImportService.importShipments(c, user, [shipmentId]);
    const m = await gateMovementService.get(imported!.movementId!, c);
    await gateMovementRepository.update(m.id, c, { releaseGates: m.releaseGates.map((g) => (isSettledGate(g.g) ? { ...g, s: "Pending" as const, note: "" } : g)) });
    const [theirs, mine] = [randomUUID(), randomUUID()];
    const storageOf = (movementId: string, sellingId: string) => ({ ref: `warehouse:${movementId}:storage`, sellingId, description: "Warehouse storage", qty: 30, unitPrice: 220, amount: 6600, currency: "CZK", invoice: true, addedAt: new Date().toISOString() });
    (invoicing as unknown as Record<string, unknown>)._internalWarehouseChargeList = vi.fn(async () => ({ lines: [storageOf(randomUUID(), theirs), storageOf(m.id, mine)], others: [] }));
    await expect(gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", true, { how: "invoiced", sellingId: theirs }, "user")).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Storage settled: that selling line bills another gate record of the job — pick this record's line, or one the job's Selling holds for it",
    });
    await expect(gateMovementService.setReleaseGate(m.id, c, user, "Charges", true, { how: "invoiced", sellingId: theirs }, "user")).rejects.toMatchObject({ code: "failed_precondition" });
    // Its own line is taken.
    expect(line(await gateMovementService.setReleaseGate(m.id, c, user, "Storage settled", true, { how: "invoiced", sellingId: mine }, "user"), "Storage settled")).toMatchObject({ s: "OK" });
  });
});
