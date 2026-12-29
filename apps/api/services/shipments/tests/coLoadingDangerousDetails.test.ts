import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import type { CargoDimensionLine } from "../interfaces/interfaces";
import { detailsTold, earlierSaves, goodsCompleted, isDangerousNotice } from "../lib/coLoadingDangerousDetails";
import { dangerousSinceLinkedNotice } from "../lib/coLoadingBoxOverNotice";

const line = (adrUn: string | null, adrClass: string | null, pieces = "1", more: Partial<CargoDimensionLine> = {}): CargoDimensionLine => ({ pieces, lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "", packageType: "", stackable: "", adrUn, adrClass, ...more });

describe("the goods a save completed for the first time (CO31-3177)", () => {
  it("are those of a half-filled line that has both its UN number and its class now", () => {
    expect(goodsCompleted({ before: [line("1263", null)], after: [line("1263", "3")] })).toEqual(["UN 1263 · class 3"]);
    expect(goodsCompleted({ before: [line(null, "3")], after: [line("1263", "3")] })).toEqual(["UN 1263 · class 3"]);
    // Ticked as dangerous only, on the shipment or by its packing group: nothing was named yet.
    expect(goodsCompleted({ before: [line(null, null)], after: [line("1263", "3")] })).toEqual(["UN 1263 · class 3"]);
    expect(goodsCompleted({ before: [line("1950", "2.1"), line(null, null, "2", { adrPackingGroup: "II" })], after: [line("1950", "2.1"), line("1263", "3", "2")] })).toEqual(["UN 1263 · class 3"]);
  });

  it("are none for a line still half filled, complete before, or changed once complete", () => {
    expect(goodsCompleted({ before: [line(null, null)], after: [line("1263", null)] })).toEqual([]);
    expect(goodsCompleted({ before: [line("1263", "3")], after: [line("1263", "3")] })).toEqual([]);
    expect(goodsCompleted({ before: [line("1263", "3")], after: [line("1263", "8")] })).toEqual([]);
    // A plain line made dangerous beside one named in full: the message was complete.
    expect(goodsCompleted({ before: [line("1950", "2.1"), line(null, null, "2")], after: [line("1950", "2.1"), line("1263", "3", "2")] })).toEqual([]);
  });

  it("follow a line whose place moved when another was taken off", () => {
    expect(goodsCompleted({ before: [line("1950", "2.1", "9"), line("1263", null, "2")], after: [line("1263", "3", "2")] })).toEqual(["UN 1263 · class 3"]);
    expect(goodsCompleted({ before: [line("1263", null, "9"), line("1950", "2.1", "2")], after: [line("1950", "2.1", "2")] })).toEqual([]);
  });

  it("are none when the line was complete in an earlier save: cleared and filled again tells nothing", () => {
    const save = { before: [line("1263", null)], after: [line("1263", "8")] };
    const cleared = { before: [line("1263", "3")], after: [line("1263", null)] };
    expect(goodsCompleted(save, [cleared])).toEqual([]);
    expect(goodsCompleted(save, [{ before: [line(null, null)], after: [line("1263", null)] }])).toEqual(["UN 1263 · class 8"]);
  });
});

describe("the earlier saves out of the shipment's history", () => {
  it("are those older than the save itself and not older than the first message", () => {
    const save = { before: [line("1263", null)], after: [line("1263", "3")] };
    const entry = (before: CargoDimensionLine[], after: CargoDimensionLine[], at: string) => ({ oldValue: JSON.stringify(before), newValue: JSON.stringify(after), changedAt: new Date(at) });
    const history = [
      entry(save.after, [line("1263", "4.1")], "2026-11-20T13:00:00Z"),
      entry(save.before, save.after, "2026-11-20T12:00:00Z"),
      entry([line(null, null)], save.before, "2026-11-20T11:00:00Z"),
      entry([line("1263", "3")], [line(null, null)], "2026-11-01T11:00:00Z"),
    ];
    expect(earlierSaves(history, save, new Date("2026-11-20T10:59:00Z"))).toEqual([{ before: [line(null, null)], after: save.before }]);
  });
});

describe("whether the chat has said it already", () => {
  const words = (adr: string[], completed = false) => dangerousSinceLinkedNotice({ jobNumber: "CZLCL1", personInCharge: "", holidayCover: "" }, { name: "WEEK 51", createdById: null }, [], adr, "u", [], completed).message;
  const goods = ["UN 1263 · class 3"];
  it("tells once more after an incomplete first message only", () => {
    expect(detailsTold([words(["UN 1263"])], goods)).toBe(false);
    expect(detailsTold([words([])], goods)).toBe(false);
    expect(detailsTold([words(goods)], goods)).toBe(true);
    // The first is still being written: this one goes, and the first then finds it said.
    expect(detailsTold(["Any news of the vessel?"], goods)).toBe(false);
    expect([words(goods, true)].some(isDangerousNotice)).toBe(true);
  });
  it("tells once per goods, and does not take class 3 for class 3.1", () => {
    expect(detailsTold([words(["UN 1263"]), words(goods, true)], goods)).toBe(true);
    expect(detailsTold([words(["UN 1263"]), words(["UN 1263 · class 3.1"], true)], goods)).toBe(false);
  });
});
