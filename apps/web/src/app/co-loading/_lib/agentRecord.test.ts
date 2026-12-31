import { describe, expect, it } from "vitest";
import { canLoadPart, holdWords, partMissing, queueNotes, reasonMissing, reasonOptions, recordBy, SHORT_REASONS } from "./agentRecord";

const cargo = { colli: 10, weightKg: 1200, volumeCbm: 0 };

describe("what we and a handling agent tell each other", () => {
  it("asks for a reason, and for words with Other", () => {
    expect(reasonMissing({ reason: "", note: "x" })).toMatch(/Pick/);
    expect(reasonMissing({ reason: "other", note: " " })).toMatch(/few words/);
    expect(reasonMissing({ reason: "customs", note: "" })).toBeNull();
    expect(reasonOptions(SHORT_REASONS).map((o) => o.label)).toEqual(["No space", "Cargo not ready", "Customs", "Documents missing", "Damaged", "Other"]);
  });
  it("takes a part of the colli only", () => {
    expect([0, 1, 2].map(canLoadPart)).toEqual([false, false, true]);
    expect(partMissing(6, 10)).toBeNull();
    for (const n of [null, 0, 10, 1.5]) expect(partMissing(n, 10)).toBe("Give a number from 1 to 9.");
  });
  it("shows beside a shipment the hold, the mark's words and our note, and nothing of an older API", () => {
    expect(queueNotes(cargo, String)).toEqual([]);
    expect(queueNotes({ ...cargo, ourNote: "By the 5th", loadNote: "6 of 10 colli", hold: { reason: "shipper", note: "called", at: "today" } }, String).map((n) => n.text)).toEqual(["On hold since today: Shipper not reachable: called", "6 of 10 colli", "Our note: By the 5th"]);
    expect(holdWords({ reason: "other", note: "Strike" })).toBe("Strike");
  });
  it("shows what is damaged and was measured beside what is declared, amber while it waits for us", () => {
    const measured = { colli: 9, weightKg: 1250, volumeCbm: null, at: "", differs: true, accepted: false, toAccept: true };
    const notes = (more: object) => queueNotes({ ...cargo, ...more }, String).map((n) => [n.tone, n.text]);
    expect(notes({ damage: "Wet carton", measured })).toEqual([["amber", "Damage: Wet carton"], ["amber", "Measured 9 colli · 1,250 kg, declared 10 colli · 1,200 kg"]]);
    expect(notes({ measured: { ...measured, accepted: true, toAccept: false } })).toEqual([["plain", "Measured 9 colli · 1,250 kg, declared 10 colli · 1,200 kg - accepted for the box"]]);
    expect(notes({ measured: { ...measured, colli: 10, weightKg: null, differs: false, toAccept: false } })).toEqual([["plain", "Measured 10 colli, as declared"]]);
    expect(notes({ measured: { ...measured, colli: null, weightKg: 1200.4 } })).toEqual([["amber", "Measured 1,200.4 kg, declared 1,200 kg"]]);
    expect(notes({ measured: { ...measured, colli: null, weightKg: null, volumeCbm: 4 } })).toEqual([["amber", "Measured 4 cbm, declared nothing"]]);
  });
  it("names who did it as each side may read it", () => {
    expect(recordBy({ side: "ours", byName: "" }, true)).toBe("We");
    expect(recordBy({ side: "ours", byName: "Jana" }, false)).toBe("Jana");
    expect(recordBy({ side: "agent", byName: "Wang" }, true)).toBe("Wang");
  });
});
