import { describe, expect, it } from "vitest";
import { agentWords, boxMoneyHidden, coordinatorsProblem, datesChangedWords, holdReasonWords, jobsWords, loadedColliProblem, loadNoteOf, markWords, sentences, shortReasonProblem, shortReasonWords, stageWords } from "../lib/coLoadingAgentRecord";

describe("what we and a handling agent tell each other", () => {
  it("asks for a reason of the list, and for words with Other", () => {
    expect(shortReasonProblem("", "")).toMatch(/pick the reason/);
    expect(shortReasonProblem("toString", "")).toMatch(/pick the reason/);
    expect(shortReasonProblem("other", "  ")).toMatch(/few words/);
    expect(shortReasonProblem("no_space", "x".repeat(301))).toMatch(/300/);
    expect(shortReasonProblem("no_space", "")).toBeNull();
    expect(shortReasonWords("no_space", " too high ")).toBe("No space: too high");
    expect(shortReasonWords("other", "Strike")).toBe("Strike");
    expect(shortReasonWords("", "")).toBe("");
    expect(holdReasonWords("shipper", "")).toBe("Shipper not reachable");
  });

  it("takes a part of one loaded shipment's colli, never none or all", () => {
    expect(loadedColliProblem("loaded", 6, [10])).toBeNull();
    for (const n of [0, 10, 11, 1.5]) expect(loadedColliProblem("loaded", n, [10])).toMatch(/from 1 to 9/);
    expect(loadedColliProblem("loaded", 1, [10, 5])).toMatch(/Only one/);
    expect(loadedColliProblem("short_shipped", 1, [10])).toMatch(/Only one/);
    expect(loadedColliProblem("loaded", 1, [0])).toMatch(/does not say/);
  });

  it("says beside a mark only what belongs to it", () => {
    expect(loadNoteOf({ loadState: "short_shipped", shortReason: "customs", shortNote: "" }, 10)).toBe("Customs");
    expect(loadNoteOf({ loadState: "loaded", loadedColli: 6 }, 10)).toBe("6 of 10 colli");
    expect(loadNoteOf({ loadState: "booked", shortReason: "customs", loadedColli: 6 }, 10)).toBe("");
  });

  it("puts an act in words", () => {
    expect(markWords("short_shipped", "A, B", "No space")).toBe("A, B marked Short-shipped: No space");
    expect(markWords("in_hub", "A")).toBe("A marked not loaded");
    expect(jobsWords(["3", "2", "1", "4", "5", "7", "6"])).toBe("1, 2, 3, 4, 5 and 2 more");
    expect(sentences("Taken out", "", "Reason: full.")).toBe("Taken out. Reason: full");
    const was = { vessel: "MSC Anna", voyage: "1W", cutoffDate: "2027-01-05", departureDate: null };
    expect(datesChangedWords(was, was)).toBe("");
    expect(datesChangedWords(was, { ...was, cutoffDate: "2027-01-07", departureDate: "2027-01-10" })).toBe("Cut-off 05.01.2027 → 07.01.2027, departure none → 10.01.2027");
    expect(stageWords("open", null)).toBe("Open for cargo again");
    expect(stageWords("departed", "2027-01-05")).toBe("Departed on 05.01.2027");
  });

  it("names the amount of a charge for the box to the agent and our managers only", () => {
    expect(["agent", "superadmin", "admin", "manager", "user", "warehouse", ""].map(boxMoneyHidden)).toEqual([false, false, false, false, true, true, true]);
    const box = { did: "answered", shipmentIds: [], text: "Accepted the agent's charge: Storage", agentText: "Your charge is accepted: 250.00 EUR, Storage" };
    expect(agentWords(box, { role: "user" })).toBe(box.text);
    for (const reader of [undefined, { role: "agent" }, { role: "manager" }]) expect(agentWords(box, reader)).toBe(box.agentText);
    // One for a shipment is a cost of the job, which our people read there.
    expect(agentWords({ ...box, shipmentIds: ["s1"] }, { role: "user" })).toBe(box.agentText);
    expect(agentWords({ ...box, did: "note" }, { role: "user" })).toBe(box.agentText);
  });

  it("takes as coordinators only the company's own people who work in the app", () => {
    const users = [{ id: "a", role: "user" }, { id: "w", role: "warehouse" }];
    expect(coordinatorsProblem(["a"], users)).toBeNull();
    expect(coordinatorsProblem([], users)).toBeNull();
    for (const id of ["w", "gone"]) expect(coordinatorsProblem([id], users)).toMatch(/must be a user/);
    expect(coordinatorsProblem(Array.from({ length: 11 }, () => "a"), users)).toMatch(/at most 10/);
  });
});
