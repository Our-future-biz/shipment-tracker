import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { boxOverNotice, dangerousSinceLinkedNotice } from "../lib/coLoadingBoxOverNotice";
import { boxIsOver, overByHand, overStep, overWords, sinceLinked, sinceLinkedWords } from "../lib/coLoadingCargoChange";

describe("cargo changed since linked (Council Outlay 14, C4)", () => {
  it("says what a shipment's cargo changed by since it was linked", () => {
    expect(sinceLinked({ weightKg: 4750, volumeCbm: 6.4 }, { weightKg: 4400, volumeCbm: 4 })).toEqual({ weightKg: 350, volumeCbm: 2.4 });
    expect(sinceLinked({ weightKg: 4000, volumeCbm: 4 }, { weightKg: 4400, volumeCbm: 4 })).toEqual({ weightKg: -400, volumeCbm: 0 });
    // Rounding is no change; a link from before this was remembered says nothing.
    expect(sinceLinked({ weightKg: 4400.4, volumeCbm: 4.004 }, { weightKg: 4400, volumeCbm: 4 })).toBeNull();
    expect(sinceLinked({ weightKg: 4750, volumeCbm: 6.4 }, { weightKg: null, volumeCbm: null })).toBeNull();
  });

  it("puts the change in words", () => {
    expect(sinceLinkedWords({ weightKg: 350, volumeCbm: 2.4 })).toBe("+2.4 cbm, +350 kg since linked");
    expect(sinceLinkedWords({ weightKg: -400, volumeCbm: 0 })).toBe("−400 kg since linked");
    expect(sinceLinkedWords(null)).toBe("");
  });

  const meter = (used: number, limit: number, state: string) => ({ used, limit, state });
  const over = { volume: meter(66.2, 64.9, "over"), weight: meter(20000, 26200, "room") };

  it("knows a box that is over, and by what", () => {
    expect(boxIsOver(over)).toBe(true);
    expect(boxIsOver({ volume: meter(60, 64.9, "nearly_full"), weight: null })).toBe(false);
    expect(boxIsOver({ volume: null, weight: meter(29000, 26200, "beyond") })).toBe(true);
    expect(overWords(over)).toBe("volume 66.2 of 64.9 cbm");
    expect(overWords({ volume: over.volume, weight: meter(27100, 26200, "over") })).toBe("volume 66.2 of 64.9 cbm, weight 27,100 of 26,200 kg");
    // A hair over: never the same figure twice (CO31-3194).
    expect(overWords({ volume: meter(64.915, 64.9, "over"), weight: meter(26200.4, 26200, "over") })).toBe("volume 64.915 of 64.9 cbm, weight 26,200.4 of 26,200 kg");
  });

  it("tells about an over box once, and again only after it was back within its limits", () => {
    expect(overStep(true, false)).toBe("tell");
    expect(overStep(true, true)).toBe("keep");
    expect(overStep(false, true)).toBe("clear");
    expect(overStep(false, false)).toBe("keep");
  });

  it("knows a box over its limit by hand from one a change of cargo took over", () => {
    const row = (shipmentId: string, volumeCbm = 0) => ({ shipmentId, counted: true, sinceLinked: volumeCbm ? { weightKg: 0, volumeCbm } : null });
    // Over on the day of the roll already, and this shipment counts what it did then.
    expect(overByHand({ ...over, rows: [row("a"), row("b")] }, "a")).toBe(true);
    // Its cargo changed: told about, also when the box was over before.
    expect(overByHand({ ...over, rows: [row("a", 0.5), row("b")] }, "a")).toBe(false);
    // Another one's cargo took the box over since, and nobody was told yet.
    expect(overByHand({ ...over, rows: [row("a"), row("b", 5)] }, "a")).toBe(false);
    expect(overByHand({ ...over, rows: [row("b")] }, "a")).toBe(false);
  });

  it("writes the chat line, tagging the Person in Charge, the Holiday Cover and the sailing's maker, never the one who changed it", () => {
    const users = [
      { id: "u-pic", email: "pic@x.cz", displayName: "Jana Nová" },
      { id: "u-cover", email: "cover@x.cz", displayName: "" },
      { id: "u-maker", email: "maker@x.cz", displayName: "Petr Malý" },
    ];
    const shipment = { jobNumber: "CZLCL1", personInCharge: "PIC@x.cz", holidayCover: "cover@x.cz — Cover" };
    const cargo = { now: { weightKg: 4750, volumeCbm: 6.4 }, change: { weightKg: 350, volumeCbm: 2.4 } };
    const notice = boxOverNotice(shipment, { name: "WEEK 51", createdById: "u-maker" }, users, over, cargo, "u-other");
    expect(notice.tagged.map((u) => u.id)).toEqual(["u-pic", "u-cover", "u-maker"]);
    expect(notice.message).toBe(
      "Co-Loading sailing WEEK 51 is now over its limit: volume 66.2 of 64.9 cbm.\nCZLCL1 counts 4,750 kg · 6.4 cbm in the box (+2.4 cbm, +350 kg since linked).\n@Jana Nová @cover@x.cz @Petr Malý",
    );
    // The Person in Charge changed it and also made the sailing: only the cover is told.
    const own = boxOverNotice(shipment, { name: "WEEK 51", createdById: "u-pic" }, users, over, { ...cargo, change: null }, "u-pic");
    expect(own.tagged.map((u) => u.id)).toEqual(["u-cover"]);
    expect(own.message).toContain("counts 4,750 kg · 6.4 cbm in the box.");
  });
});

describe("dangerous goods declared after linking, worded by where the sailing stands (Test Council S1-11)", () => {
  const users = [
    { id: "u-pic", email: "pic@x.cz", displayName: "Jana Nová" },
    { id: "u-maker", email: "maker@x.cz", displayName: "Petr Malý" },
  ];
  const managers = [{ id: "u-boss", email: "boss@x.cz", displayName: "Eva Šéfová" }];
  const shipment = { jobNumber: "CZLCL1", personInCharge: "pic@x.cz", holidayCover: "" };
  const notice = (stage: string) => dangerousSinceLinkedNotice(shipment, { name: "WEEK 51", createdById: "u-maker", stage }, users, ["UN 1263 · class 3"], "u-other", managers);

  it("asks for the check before closing while the sailing is open, and before stuffing once it is closed", () => {
    expect(notice("open").message.split("\n")[1]).toBe("Check that the box and the service take it, and that its dangerous goods declaration is in hand, before the sailing is closed for cargo.");
    expect(notice("closed").message.split("\n")[1]).toBe("The sailing is closed for cargo: check that the box and the service take it, and that its dangerous goods declaration is in hand, before the box is stuffed.");
    // The managers are not told while there is still time.
    expect(notice("closed").tagged.map((u) => u.id)).toEqual(["u-pic", "u-maker"]);
  });

  it("says the box sailed with it, and tags the managers too, once it has left", () => {
    for (const stage of ["departed", "arrived", "devanned"]) {
      const left = notice(stage);
      expect(left.message.split("\n")[1]).toBe("The box has sailed with dangerous goods it was not declared with: tell the carrier and the manager now.");
      expect(left.tagged.map((u) => u.id)).toEqual(["u-pic", "u-maker", "u-boss"]);
    }
  });
});
