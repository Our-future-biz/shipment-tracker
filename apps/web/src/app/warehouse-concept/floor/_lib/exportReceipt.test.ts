import { describe, expect, it } from "vitest";
import { gateSteps } from "@/app/warehouse-concept/gate-log/_lib/steps";
import { applyPending, type QueueItem } from "./queue";
import { exportReceiptAfter, sentStampWords } from "./exportReceipt";

const T = "2026-11-20T08:00:00.000Z";

// Review of system-26: the stamped row reached the cache (online) - or the queued stamp marked the step done
// (offline) - before the stamp's answer, so the receipt screen was gone before it could ask for the exception,
// and the server's notice was thrown away. The post-receipt screen is now kept from the stamp's own answer.
describe("what follows the export receipt", () => {
  it("the step is done before the answer is back - online and queued alike - so it cannot decide the screen", () => {
    const m = {
      id: "m1",
      visit: "příjem",
      status: "In Warehouse",
      armed: false,
      releaseGates: [],
      gateIn: T,
      gateOut: null,
      impRelease: null,
      expDraft: T,
      expReceipt: null,
      events: [],
      needsReweigh: false,
      surveys: [],
      exceptions: [],
      openExceptions: 0,
    } as unknown as Parameters<typeof gateSteps>[0] & Parameters<typeof applyPending>[0];
    const nextReceipt = (x: typeof m) => gateSteps(x).find((s) => s.kind === "expReceipt" && s.state === "next");
    expect(nextReceipt(m)).toBeDefined();
    expect(nextReceipt({ ...m, expReceipt: T })).toBeUndefined();
    const queued = { id: "q1", userId: "u", userName: "U", movementId: "m1", ref: "R", label: "Receipt", recordedAt: T, createdAt: T, state: "waiting", attempts: 0, kind: "stamp", payload: { kind: "expReceipt", receipt: { pieces: 8, condition: "Damaged", location: "A-01" } } } as QueueItem;
    expect(nextReceipt(applyPending(m, [queued]))).toBeUndefined();
  });

  const facts = (pieces: number, condition = "Good") => ({ pieces, condition, location: "A-01" });

  it("a short receipt says the Short is open (sent) or opens once sent (queued), with the server's notice", () => {
    expect(exportReceiptAfter(10, facts(8), { outcome: "stamped", notice: "Short 2 colli — a Short exception is open" })).toEqual({
      facts: facts(8),
      short: 2,
      ask: null,
      notice: "Short 2 colli — a Short exception is open",
      queued: false,
    });
    expect(exportReceiptAfter(10, facts(8), null)).toMatchObject({ short: 2, ask: null, notice: "", queued: true });
  });

  it("asks for the Over or Damaged exception after the receipt", () => {
    expect(exportReceiptAfter(10, facts(12), { outcome: "stamped", notice: "" })).toMatchObject({ short: 0, ask: { type: "Over", pieces: 2 } });
    expect(exportReceiptAfter(10, facts(10, "Wet"), null)).toMatchObject({ short: 0, ask: { type: "Damaged", pieces: 1 }, queued: true });
    expect(exportReceiptAfter(10, facts(8, "Wet"), null)).toMatchObject({ short: 2, ask: { type: "Damaged", pieces: 1 } });
  });

  it("shows the server's notice whenever it has one, even when the count was right", () => {
    expect(exportReceiptAfter(10, facts(10), { outcome: "stamped", notice: "Receipt stamped 08:00 (recorded offline, sent 08:05)" })).toMatchObject({ short: 0, ask: null, notice: "Receipt stamped 08:00 (recorded offline, sent 08:05)" });
  });

  it("nothing to show for a right count in good order - nor when another phone's receipt was first (this count does not stand)", () => {
    expect(exportReceiptAfter(10, facts(10), { outcome: "stamped", notice: " " })).toBeNull();
    expect(exportReceiptAfter(10, facts(10), null)).toBeNull();
    expect(exportReceiptAfter(10, facts(8), { outcome: "stamped_by_someone_else", notice: "Stamped by Jana at 07:58" })).toBeNull();
    expect(exportReceiptAfter(10, facts(8), { outcome: "already_stamped", notice: "" })).toBeNull();
  });
});

describe("what a stamp sent from the phone says", () => {
  it("stamped, and the server's notice whenever it is not empty", () => {
    expect(sentStampWords("Gate-in", "stamped", "")).toEqual([{ tone: "success", text: "Gate-in stamped" }]);
    expect(sentStampWords("Gate-in", "stamped", "Gate-in stamped 07:10 (recorded offline, sent 07:40)")).toEqual([
      { tone: "success", text: "Gate-in stamped" },
      { tone: "info", text: "Gate-in stamped 07:10 (recorded offline, sent 07:40)" },
    ]);
    expect(sentStampWords("WH release", "stamped", "", "WH release stamped — released to Novák")).toEqual([{ tone: "success", text: "WH release stamped — released to Novák" }]);
  });

  it("what the server found instead when it stamped nothing", () => {
    expect(sentStampWords("Gate-in", "already_stamped", "")).toEqual([{ tone: "info", text: "Gate-in was already stamped" }]);
    expect(sentStampWords("Gate-in", "stamped_by_someone_else", "Stamped by Jana at 07:58")).toEqual([{ tone: "info", text: "Stamped by Jana at 07:58" }]);
  });
});
