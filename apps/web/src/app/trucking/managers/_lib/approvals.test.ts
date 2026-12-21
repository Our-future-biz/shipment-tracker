import { describe, expect, it } from "vitest";
import type { TruckingApprovalRow, TruckingManagersApprovals } from "@/hooks/useTruckingApprovals";
import { QUEUES, answerKindOf, approvalsBadge, queueFigure, statePill, stateText, urgentBadge } from "./approvals";
import { managersHref, managersTabOf } from "./cockpit";

describe("the answer a row of Approvals is given on the page", () => {
  const act = (kind: string) => ({ kind, id: "x1", key: "" }) as TruckingApprovalRow["act"];
  const figures = { sellCzk: 1000, buyCzk: 950 } as TruckingApprovalRow["margin"];

  it("is the one its act names", () => {
    expect(answerKindOf({ act: act("margin"), margin: figures })).toBe("margin");
    expect(answerKindOf({ act: act("notice"), margin: null })).toBe("notice");
    expect(answerKindOf({ act: act("company"), margin: null })).toBe("company");
    expect(answerKindOf({ act: null, margin: null })).toBeNull();
  });

  // A margin row's consignment id once fell through to Company approval's endpoint.
  it("is none, never Company approval, for a margin without its figures or an act the page does not know", () => {
    expect(answerKindOf({ act: act("margin"), margin: null })).toBeNull();
    expect(answerKindOf({ act: act("somethingNew"), margin: null })).toBeNull();
  });
});

const queues = (over: Partial<TruckingManagersApprovals["queues"]> = {}) => ({ ...(Object.fromEntries(QUEUES.map((q) => [q.key, []])) as unknown as TruckingManagersApprovals["queues"]), ...over });
const row = (over: Partial<TruckingApprovalRow>) => ({ state: "yours", nobodyHere: false, why: "", act: null, ...over }) as TruckingApprovalRow;

describe("the Approvals tab", () => {
  it("is in the address, and an unknown tab is the Cockpit", () => {
    expect(managersHref({ tab: "approvals", scope: null, signal: null })).toBe("/trucking/managers?tab=approvals");
    expect([managersTabOf("approvals"), managersTabOf("money"), managersTabOf("people"), managersTabOf(null)]).toEqual(["approvals", "money", "cockpit", "cockpit"]);
  });

  it("counts what waits on its badge, and never says 0 for a queue that was not read", () => {
    const exact = { yours: false, nobody: false };
    expect(approvalsBadge({ approvals: { queues: queues(), waiting: 7, countsAtLeast: exact }, isError: false })).toBe("7");
    expect(approvalsBadge({ approvals: { queues: queues(), waiting: 0, countsAtLeast: exact }, isError: false })).toBeNull();
    expect(approvalsBadge({ approvals: { queues: queues({ margin: null }), waiting: 3, countsAtLeast: exact }, isError: false })).toBe("3+");
    expect(approvalsBadge({ approvals: { queues: queues({ margin: null }), waiting: 0, countsAtLeast: exact }, isError: false })).toBe("–");
    // Every queue read, but not the hauliers' companies or the claims the counts are made over.
    const less = { yours: true, nobody: true };
    expect(approvalsBadge({ approvals: { queues: queues(), waiting: 2, countsAtLeast: less }, isError: false })).toBe("2+");
    expect(approvalsBadge({ approvals: { queues: queues(), waiting: 0, countsAtLeast: less }, isError: false })).toBe("–");
    expect([approvalsBadge({ approvals: null, isError: true }), approvalsBadge({ approvals: null, isError: false })]).toEqual(["–", null]);
  });

  it("the Money and the Hauliers tab count their URGENT rows from the server's badges, and never hide that a part was not read", () => {
    const tab = (urgent: number, partial = false) => ({ urgent, partial });
    expect([urgentBadge(tab(3), false), urgentBadge(tab(0), false), urgentBadge(tab(3, true), false), urgentBadge(tab(0, true), false)]).toEqual(["3", null, "3+", "–"]);
    // The badges not read yet, or not at all; the tab itself not read.
    expect([urgentBadge(undefined, false), urgentBadge(undefined, true), urgentBadge(null, false)]).toEqual([null, "–", "–"]);
  });

  it("counts apart what waits for something else, or is decided", () => {
    expect(queueFigure([row({}), row({ state: "another" }), row({ state: "waitsFirst" }), row({ state: "decided" })])).toBe("2 waiting · 2 more");
    expect([queueFigure([row({})]), queueFigure(null)]).toEqual(["1 waiting", "not known"]);
  });

  it("says whose a row is, and when nobody here can answer it what to do", () => {
    expect(statePill(row({})).label).toBe("Yours to answer");
    expect(statePill(row({ state: "another" })).label).toBe("Needs another manager");
    expect(statePill(row({ state: "another", nobodyHere: true }))).toEqual({ tone: "red", label: "Nobody here can approve" });
    expect(statePill(row({ act: { kind: "company", id: "c", key: "" } })).label).toBe("Company approval first");
    expect(stateText(row({ state: "another", why: "Four eyes", nobodyHere: true }))).toMatch(/^Four eyes\. Every manager at work today is barred: an admin/);
    expect(stateText(row({ why: "" }))).toBe("");
  });
});
