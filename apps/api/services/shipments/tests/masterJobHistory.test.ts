import { describe, expect, it } from "vitest";
import { containerChanges, fieldChanges } from "../lib/masterJobHistory";

describe("what a save changed on a master job", () => {
  it("is a line for each field that differs, an empty value being none", () => {
    const before = { vessel: "MSC ANNA", voyage: "", estimatedArrival: null, pol: "CNNGB" };
    expect(fieldChanges(before, { vessel: "MSC BELLA", voyage: "1E", estimatedArrival: "2026-12-30", pol: "CNNGB" })).toEqual([
      { field: "vessel", oldValue: "MSC ANNA", newValue: "MSC BELLA" },
      { field: "voyage", oldValue: null, newValue: "1E" },
      { field: "estimatedArrival", oldValue: null, newValue: "2026-12-30" },
    ]);
    expect(fieldChanges({ pol: null }, { pol: "" })).toEqual([]);
  });

  it("leaves out the bookkeeping: ids, moments, the cover's own record", () => {
    expect(fieldChanges({}, { updatedAt: new Date(), shipperId: "x", absenceCover: {}, noteAt: new Date() })).toEqual([]);
  });
});

describe("what a save changed on its containers", () => {
  const box = { containerNumber: "MSKU1234565", sealNumber: "S1", type: "40' HC", shipmentIds: ["a"] };
  const names = new Map([["a", "CZLCL00000001"], ["b", "CZLCL00000002"]]);
  const change = (before: (typeof box)[], after: (typeof box)[], renamed = new Map<string, string>()) => containerChanges(before, after, renamed, names);

  it("is a line for one added, changed or taken off, and none for the rest", () => {
    expect(change([], [box])).toEqual([{ field: "container", subject: "MSKU1234565", oldValue: null, newValue: "40' HC · seal S1 · CZLCL00000001" }]);
    expect(change([box], [{ ...box, sealNumber: "", shipmentIds: ["b", "a"] }])).toEqual([
      { field: "container", subject: "MSKU1234565", oldValue: "40' HC · seal S1 · CZLCL00000001", newValue: "40' HC · CZLCL00000001, CZLCL00000002" },
    ]);
    expect(change([box], [])).toMatchObject([{ subject: "MSKU1234565", newValue: null }]);
    expect(change([box], [{ ...box }])).toEqual([]);
  });

  it("is one line for a corrected number, with both", () => {
    const changes = change([box], [{ ...box, containerNumber: "TGHU7654329" }], new Map([["TGHU7654329", "MSKU1234565"]]));
    expect(changes).toMatchObject([{ subject: "TGHU7654329", oldValue: expect.stringMatching(/^MSKU1234565 · /), newValue: expect.stringMatching(/^TGHU7654329 · /) }]);
  });
});
