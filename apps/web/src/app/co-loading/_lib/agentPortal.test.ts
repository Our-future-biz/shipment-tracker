import { describe, expect, it } from "vitest";
import { agentPath } from "@/lib/agentAccount";
import { agentMissingWords, agentHomeHref, agentSailingHref, agentSailingMarks, agentsOf, agentShown, noAgentSailings, noCargoWords, notAllWords, takesCargo } from "./agentPortal";

describe("the agent portal", () => {
  it("links a sailing inside the only part of the app an agent may open", () => {
    expect(agentPath(agentSailingHref("s1"))).toBe(true);
    expect(agentSailingHref("s1", "a1")).toBe("/co-loading/agent/s1?agent=a1");
    expect([agentSailingHref("s1", undefined, true), agentHomeHref(undefined, "x"), agentHomeHref("a1", "x"), agentHomeHref()]).toEqual(["/co-loading/agent/s1?book=1", "/co-loading/agent?service=x", "/co-loading/agent?agent=a1&service=x", "/co-loading/agent"]);
  });

  it("offers each agent an open service names once, and shows the one asked for while there is one", () => {
    const at = (handlingAgentId: string | null, closedAt: string | null = null) => ({ handlingAgentId, closedAt });
    expect(agentsOf([at("a"), at(null), at("b"), at("a"), at("c", "2026-12-01")])).toEqual(["a", "b"]);
    expect([agentShown(["a", "b"], "b"), agentShown(["a", "b"], "x"), agentShown(["a"], null), agentShown([], "b")]).toEqual(["b", "a", "a", ""]);
  });

  it("says what is missing in the box, and why the list is empty", () => {
    expect(agentMissingWords({ weight: 0, volume: 0 })).toBe("");
    expect(agentMissingWords({ weight: 1, volume: 2 })).toBe("1 shipment has no full weight yet and 2 shipments have no full volume yet: the box is fuller than shown.");
    expect(noAgentSailings(0, true)).toMatch(/assigned to your company/);
    expect(noAgentSailings(2, true)).toBe("No sailing is still to come.");
  });

  it("marks a sailing past its departure day, which takes no cargo, and a booking after the cut-off as late", () => {
    const at = (more: object) => ({ stage: "open", direction: "export", cutoffDate: null, departureDate: null, ...more });
    const today = "2026-12-31";
    const [late, slipped] = [at({ cutoffDate: "2026-12-30", departureDate: today }), at({ cutoffDate: "2026-12-20", departureDate: "2026-12-30" })];
    const marks = (s: Parameters<typeof agentSailingMarks>[0]) => agentSailingMarks(s, today).map((m) => m.text);
    expect(marks(at({ cutoffDate: today }))).toEqual([]);
    expect(marks(late)).toEqual(["Departs today", "Cut-off passed: late booking on request"]);
    expect(marks({ ...late, direction: "import" })).toEqual(["Departs today", "Cut-off passed"]);
    // Closed for cargo is said by its stage's own mark; one still Open past its day says it here.
    expect(marks({ ...late, stage: "closed" })).toEqual(["Departs today"]);
    expect([marks(slipped), marks({ ...slipped, stage: "closed" })]).toEqual([["Closed for cargo: awaiting departure"], ["Awaiting departure"]]);
    expect([marks({ ...slipped, stage: "departed" }), marks({ ...late, stage: "departed" })]).toEqual([[], []]);
    expect([takesCargo(late, today), takesCargo(slipped, today), takesCargo(at({ stage: "closed" }), today)]).toEqual([true, false, false]);
    expect([noCargoWords(late, today), noCargoWords(slipped, today)]).toEqual([null, expect.stringMatching(/departure date/)]);
  });

  it("says when a list stops before its end", () => {
    expect(notAllWords(200, 1200, "sailings")).toBe("200 of 1,200 sailings are listed.");
    expect(notAllWords(3, 3, "sailings")).toBe("");
  });
});
