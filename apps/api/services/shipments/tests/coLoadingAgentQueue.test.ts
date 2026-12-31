import { describe, expect, it } from "vitest";

import { actWords, agentRunsBoxes, boxTakesNoCargo, isAgentMark, latestDayAnywhere, markRefusal, overRealBox, queueStatus, receivedDayProblem, refuseReasonProblem, stillWithAgentRefusal, takeOutRefusal } from "../lib/coLoadingAgentQueue";

describe("the queue of an agent who runs the consolidation", () => {
  it("is for import services only", () => {
    expect(agentRunsBoxes({ direction: "import" })).toBe(true);
    expect(agentRunsBoxes({ direction: "export" })).toBe(false);
  });

  it("says where a shipment stands from its box", () => {
    const at = (stage: string, loadState = "booked", cancelled = false) => queueStatus({ cancelled, sailing: { stage, loadState } });
    expect(queueStatus({ cancelled: false, sailing: null })).toBe("waiting_box");
    expect([at("open"), at("open", "in_hub"), at("closed", "loaded"), at("departed", "loaded"), at("arrived")]).toEqual(["in_box", "in_box", "loaded", "sailed", "sailed"]);
    // Left behind, it did not sail, whatever the box did.
    expect([at("open", "short_shipped"), at("departed", "short_shipped")]).toEqual(["short_shipped", "short_shipped"]);
    expect(at("open", "loaded", true)).toBe("cancelled");
  });

  it("lets the agent fill the real container, over the planned limit, and not a kilo or a litre more", () => {
    const box = { volume: { used: 60, max: 76 }, weight: { used: 20_000, max: 26_000 } };
    expect(overRealBox(box, { volumeCbm: 16, weightKg: 6000 })).toBeNull();
    expect(overRealBox(box, { volumeCbm: 16.001, weightKg: 0 })).toMatch(/^This does not fit in the box: 76 of at most 76 cbm/);
    expect(overRealBox(box, { volumeCbm: 20, weightKg: 6001 })).toBe("This does not fit in the box: 80 of at most 76 cbm and 26,001 of at most 26,000 kg. Nothing was changed. Pick another box, or propose a new one.");
    // Overfilled by our people already: cargo that adds nothing to that meter is not refused by it.
    expect(overRealBox({ volume: { used: 80, max: 76 }, weight: null }, { volumeCbm: 0, weightKg: 500 })).toBeNull();
    // A box whose capacity is not known is not held.
    expect(overRealBox({ volume: null, weight: null }, { volumeCbm: 999, weightKg: 99_999 })).toBeNull();
  });

  it("puts cargo in an open box whose departure has not passed", () => {
    expect(boxTakesNoCargo({ stage: "open", departureDate: "2026-12-31" }, "2026-12-31")).toBeNull();
    expect(boxTakesNoCargo({ stage: "open", departureDate: null }, "2026-12-31")).toBeNull();
    expect(boxTakesNoCargo({ stage: "open", departureDate: "2026-12-30" }, "2026-12-31")).toMatch(/has passed/);
    expect(boxTakesNoCargo({ stage: "closed", departureDate: null }, "2026-12-31")).toMatch(/closed for cargo/);
  });

  it("takes out and moves while the box is open, never what is on our Master Job; one left behind is moved at any stage", () => {
    const s = (loadState = "booked", onMasterJob = false) => ({ jobNumber: "CZ1", loadState, onMasterJob });
    expect(takeOutRefusal("open", [s()], "take out")).toBeNull();
    expect(takeOutRefusal("closed", [s()], "take out")).toMatch(/nothing can be taken out/);
    expect(takeOutRefusal("closed", [s("short_shipped")], "take out")).toMatch(/nothing can be taken out/);
    expect(takeOutRefusal("closed", [s("loaded")], "move")).toMatch(/only a Short-shipped/);
    expect(takeOutRefusal("departed", [s("short_shipped")], "move")).toBeNull();
    expect(takeOutRefusal("departed", [s("short_shipped"), s("loaded")], "move")).toMatch(/only a Short-shipped/);
    expect(takeOutRefusal("open", [s(), s("booked", true)], "move")).toBe("CZ1 is on our Master Job of this box already: ask us to move it.");
  });

  it("marks until the box leaves, with the agent's marks only: In hub is our own hub", () => {
    expect([markRefusal("open"), markRefusal("closed")]).toEqual([null, null]);
    expect(markRefusal("departed")).toMatch(/has left/);
    expect(["booked", "loaded", "short_shipped", "in_hub", "", null].map(isAgentMark)).toEqual([true, true, true, false, false, false]);
  });

  it("says in the bell what was done, with our notes and at most five numbers", () => {
    expect(actWords("put", ["A", "B"])).toBe("Put in the box: A, B");
    expect(actWords("moved", ["A"], "WEEK 3", ["Reason: full"])).toBe("Moved to WEEK 3: A. Reason: full");
    expect(actWords("loaded", ["1", "2", "3", "4", "5", "6", "7"])).toBe("1, 2, 3, 4, 5 and 2 more marked Loaded");
    expect(actWords("closed", [])).toBe("Box closed for cargo");
  });

  it("checks the day of receipt and the reason of a refusal", () => {
    expect(receivedDayProblem("2026-12-31", "2026-12-31")).toBeNull();
    expect(receivedDayProblem("2027-01-01", "2026-12-31")).toMatch(/future/);
    // Already the next day in Shanghai while it is still today in Prague.
    expect(latestDayAnywhere(new Date("2026-12-31T18:00:00Z"))).toBe("2027-01-01");
    expect(latestDayAnywhere(new Date("2026-12-31T09:59:00Z"))).toBe("2026-12-31");
    for (const bad of ["", "31.12.2026", "2026-13-01"]) expect(receivedDayProblem(bad, "2026-12-31"), bad).toMatch(/Give the day/);
    expect([refuseReasonProblem(" "), refuseReasonProblem("x".repeat(301)), refuseReasonProblem("full")]).toEqual([expect.stringMatching(/Say why/), expect.stringMatching(/300/), null]);
  });
});

describe("a service taken from its agent", () => {
  it("is held by the shipments still with it, a few of them named", () => {
    expect(stillWithAgentRefusal([])).toBeNull();
    expect(stillWithAgentRefusal(["CZ1"])).toMatch(/^1 shipment is still with this handling agent \(CZ1\): it leaves/);
    expect(stillWithAgentRefusal(["1", "2", "3", "4", "5", "6", "7"])).toMatch(/^7 shipments are .*\(1, 2, 3, 4, 5 and 2 more\): they leave/);
  });
});
