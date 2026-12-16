import { describe, expect, it } from "vitest";
import { openedByTally, receivedCountRefusal, receivedForStuffing, secondCountDiffers, secondCountException, shortCountRefusal, tallyCount, tallyReceives } from "./containerRules";

// Test Council S3-05 / S3-06 / S3-07: the count of a Received tick is asked by the server too; a second count's
// difference is a Short, an Over or nothing new; a voided tally takes back only the Short it opened.
describe("the tally's count and its exceptions (Test Council S3-05, S3-06, S3-07)", () => {
  it("Received is the whole house, counted: fewer is Short, none is Not arrived, not counted is refused", () => {
    expect(receivedCountRefusal(10, 10)).toBeNull();
    expect(receivedCountRefusal(12, 10)).toBeNull();
    expect(receivedCountRefusal(8, 10)).toBe("8 of 10 colli counted is short — use Short (the house is received with what came)");
    expect(receivedCountRefusal(null, 10)).toMatch(/^Enter the colli counted first/);
    expect(receivedCountRefusal(0, 10)).toMatch(/Not arrived/);
    // The expected colli are not known: any count above none is taken, none is still not Received.
    expect(receivedCountRefusal(3, 0)).toBeNull();
    expect(receivedCountRefusal(0, 0)).toMatch(/Not arrived/);
  });

  it("a second count lower than the first opens a Short for the difference", () => {
    expect(secondCountException({ outcome: "received", pieces: 10 }, { outcome: "short", pieces: 8 }, 10)).toEqual({ type: "Short", pieces: 2 });
    expect(secondCountException({ outcome: "received", pieces: null }, { outcome: "not_arrived", pieces: null }, 10)).toEqual({ type: "Short", pieces: 10 });
    expect(secondCountException({ outcome: "short", pieces: 8 }, { outcome: "short", pieces: 6 }, 10)).toEqual({ type: "Short", pieces: 2 });
  });

  it("a second count back up to the expected opens nothing: the first tally's own Short holds those colli", () => {
    expect(secondCountException({ outcome: "short", pieces: 8 }, { outcome: "received", pieces: 10 }, 10)).toBeNull();
    expect(secondCountException({ outcome: "short", pieces: 6 }, { outcome: "short", pieces: 8 }, 10)).toBeNull();
    expect(secondCountException({ outcome: "not_arrived", pieces: null }, { outcome: "received", pieces: 10 }, 10)).toBeNull();
    expect(secondCountException({ outcome: "received", pieces: 10 }, { outcome: "received", pieces: 10 }, 10)).toBeNull();
  });

  it("a second count above the expected is an Over, never a Short", () => {
    expect(secondCountException({ outcome: "received", pieces: 10 }, { outcome: "received", pieces: 12 }, 10)).toEqual({ type: "Over", pieces: 2 });
    expect(secondCountException({ outcome: "short", pieces: 8 }, { outcome: "received", pieces: 12 }, 10)).toEqual({ type: "Over", pieces: 2 });
    // Expected colli not known: more than the first count is over it.
    expect(secondCountException({ outcome: "received", pieces: 4 }, { outcome: "received", pieces: 6 }, 0)).toEqual({ type: "Over", pieces: 2 });
  });

  it("a voided tally takes back the Short it opened - not a Damaged hold or a count dispute filed at the same tally", () => {
    const tickedAt = new Date("2026-11-27T08:15:00.000Z");
    const tally = { container: "MSKU 611 902-7", tickedAt };
    const own = { type: "Short", source: "tally", container: "MSKU 611 902-7", createdAt: new Date(tickedAt) };
    expect(openedByTally(own, tally)).toBe(true);
    expect(openedByTally({ ...own, type: "Damaged", createdAt: new Date("2026-11-27T08:16:10.000Z") }, tally)).toBe(false);
    // A second count's dispute: a Short of the same tally, opened later.
    expect(openedByTally({ ...own, createdAt: new Date("2026-11-27T09:40:00.000Z") }, tally)).toBe(false);
    expect(openedByTally({ ...own, source: "manual" }, tally)).toBe(false);
    expect(openedByTally({ ...own, container: "CAIU 900 000-1" }, tally)).toBe(false);
    // An older tally with no time kept takes back its Shorts, never a Damaged.
    expect(openedByTally(own, { ...tally, tickedAt: null })).toBe(true);
    expect(openedByTally({ ...own, type: "Damaged" }, { ...tally, tickedAt: null })).toBe(false);
  });
});
import { exportReceiptFacts, exportReceiptOf, ZERO_PIECES } from "./positionReceipt";
import { mayReweigh, needsReweigh } from "./reweigh";

// Owl Council 2, step 7 (the floor): Short keeps what came (W2), two different counts are both kept
// (T7), import cargo is not held for the scale (W6), the export receipt counts and places (W5).
// Pure rules; the tally and the stamps that use them are tested with the database.

describe("a house marked Short is received with what came (W2)", () => {
  it("the tally receives a tick, and a Short with the colli counted - never a house not arrived", () => {
    expect(tallyReceives("received", null)).toBe(true);
    expect(tallyReceives("short", 7)).toBe(true);
    expect(tallyReceives("short", null)).toBe(false);
    expect(tallyReceives("short", 0)).toBe(false);
    expect(tallyReceives("not_arrived", 0)).toBe(false);
    expect(tallyReceives("", null)).toBe(false);
  });

  it("Short is part of the house: counted, more than none, fewer than expected", () => {
    expect(shortCountRefusal(7, 10)).toBeNull();
    expect(shortCountRefusal(null, 10)).toMatch(/enter the colli counted/);
    expect(shortCountRefusal(0, 10)).toMatch(/Not arrived/);
    expect(shortCountRefusal(10, 10)).toMatch(/tick the house Received/);
    expect(shortCountRefusal(12, 10)).toMatch(/is not short/);
    // The expected colli are not known: any count above none can be short.
    expect(shortCountRefusal(3, 0)).toBeNull();
  });
});

describe("a second count of a house (T7)", () => {
  it("differs when the outcome or the count differs; an uncounted tick stands for all of it", () => {
    const received = { outcome: "received", pieces: null };
    expect(tallyCount("received", null, 10)).toBe(10);
    expect(tallyCount("not_arrived", null, 10)).toBe(0);
    expect(secondCountDiffers(received, { outcome: "received", pieces: null }, 10)).toBe(false);
    expect(secondCountDiffers(received, { outcome: "received", pieces: 10 }, 10)).toBe(false);
    expect(secondCountDiffers(received, { outcome: "received", pieces: 9 }, 10)).toBe(true);
    expect(secondCountDiffers(received, { outcome: "short", pieces: 8 }, 10)).toBe(true);
    expect(secondCountDiffers({ outcome: "short", pieces: 8 }, { outcome: "short", pieces: 8 }, 10)).toBe(false);
    expect(secondCountDiffers({ outcome: "short", pieces: 8 }, { outcome: "not_arrived", pieces: null }, 10)).toBe(true);
  });
});

describe("the re-weigh (W6)", () => {
  const lcl = { operationType: "LCL consolidation", loadType: "", handling: "Export" };
  it("is required of LCL cargo coming in for export, and only offered for import cargo", () => {
    expect(needsReweigh({ ...lcl, visit: "příjem" })).toBe(true);
    expect(needsReweigh({ ...lcl, handling: "Import", visit: "výdej" })).toBe(false);
    expect(mayReweigh({ ...lcl, handling: "Import" })).toBe(true);
  });
  it("is neither for a full container, the yard or Domestic cargo", () => {
    for (const m of [{ ...lcl, operationType: "FCL stuffing" }, { ...lcl, operationType: "Container yard storage" }, { ...lcl, handling: "Domestic" }]) {
      expect(needsReweigh({ ...m, visit: "příjem" })).toBe(false);
      expect(mayReweigh(m)).toBe(false);
    }
    expect(needsReweigh({ operationType: "Cargo storage", loadType: "Consolidation", handling: "Export", visit: "příjem" })).toBe(true);
  });
});

describe("what the export receipt counted (W5)", () => {
  it("is checked and trimmed; nothing sent is no facts", () => {
    expect(exportReceiptFacts(undefined)).toBeNull();
    expect(exportReceiptFacts({})).toBeNull();
    expect(exportReceiptFacts({ pieces: 7, condition: " Good ", location: " A-01 " })).toEqual({ pieces: 7, condition: "Good", location: "A-01" });
    expect(exportReceiptFacts({ location: "A-01" })).toEqual({ pieces: null, condition: "", location: "A-01" });
    expect(() => exportReceiptFacts({ pieces: 0 })).toThrow(ZERO_PIECES);
    expect(() => exportReceiptFacts({ pieces: 1.5 })).toThrow(/whole number/);
    expect(() => exportReceiptFacts({ location: "x".repeat(101) })).toThrow(/location is too long/);
  });

  it("is read from the receipt's own line, only while the receipt stands", () => {
    const facts = { pieces: 7, condition: "Good", location: "A-01" };
    const events = [
      { kind: "expDraft", label: "", at: "", by: "" },
      { kind: "expReceipt", label: "", at: "", by: "", receipt: { pieces: 5, condition: "", location: "" } },
      { kind: "stampVoided", label: "", at: "", by: "" },
      { kind: "expReceipt", label: "", at: "", by: "", receipt: facts },
    ];
    expect(exportReceiptOf({ expReceipt: new Date(), events })).toEqual(facts);
    // Voided (the column is empty): nothing counts.
    expect(exportReceiptOf({ expReceipt: null, events })).toBeNull();
    // A receipt stamped with no count.
    expect(exportReceiptOf({ expReceipt: new Date(), events: [{ kind: "expReceipt", label: "", at: "", by: "" }] })).toBeNull();
  });
});

describe("what may be stuffed into an export container (WC-1284)", () => {
  const T = new Date("2026-12-10T08:00:00Z");
  it("takes cargo with its WH receipt", () => {
    expect(receivedForStuffing({ expReceipt: T, gateIn: T, handling: "Export" })).toBe(true);
    expect(receivedForStuffing({ expReceipt: null, gateIn: T, handling: "Export" })).toBe(false);
  });
  it("takes Domestic cargo once it is in through the gate (its gate-in is the receipt)", () => {
    expect(receivedForStuffing({ expReceipt: null, gateIn: T, handling: "Domestic" })).toBe(true);
    expect(receivedForStuffing({ expReceipt: null, gateIn: null, handling: "Domestic" })).toBe(false);
  });
});
