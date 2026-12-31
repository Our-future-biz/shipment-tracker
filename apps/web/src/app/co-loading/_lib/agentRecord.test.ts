import { describe, expect, it } from "vitest";
import { canLoadPart, holdWords, partMissing, queueNotes, reasonMissing, reasonOptions, recordBy, SHORT_REASONS } from "./agentRecord";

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
    expect(queueNotes({}, String)).toEqual([]);
    expect(queueNotes({ ourNote: "By the 5th", loadNote: "6 of 10 colli", hold: { reason: "shipper", note: "called", at: "today" } }, String).map((n) => n.text)).toEqual(["On hold since today: Shipper not reachable: called", "6 of 10 colli", "Our note: By the 5th"]);
    expect(holdWords({ reason: "other", note: "Strike" })).toBe("Strike");
  });
  it("names who did it as each side may read it", () => {
    expect(recordBy({ side: "ours", byName: "" }, true)).toBe("We");
    expect(recordBy({ side: "ours", byName: "Jana" }, false)).toBe("Jana");
    expect(recordBy({ side: "agent", byName: "Wang" }, true)).toBe("Wang");
  });
});
