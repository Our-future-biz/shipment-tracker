import { describe, expect, it } from "vitest";
import type { TruckingApprovalRow, TruckingManagersApprovals } from "@/hooks/useTruckingApprovals";
import { QUEUES, approvalsBadge, queueFigure, statePill, stateText } from "./approvals";
import { managersHref, managersTabOf } from "./cockpit";

const queues = (over: Partial<TruckingManagersApprovals["queues"]> = {}) => ({ ...(Object.fromEntries(QUEUES.map((q) => [q.key, []])) as unknown as TruckingManagersApprovals["queues"]), ...over });
const row = (over: Partial<TruckingApprovalRow>) => ({ state: "yours", nobodyHere: false, why: "", act: null, ...over }) as TruckingApprovalRow;

describe("the Approvals tab", () => {
  it("is in the address, and an unknown tab is the Cockpit", () => {
    expect(managersHref({ tab: "approvals", scope: null, signal: null })).toBe("/trucking/managers?tab=approvals");
    expect([managersTabOf("approvals"), managersTabOf("money"), managersTabOf("people"), managersTabOf(null)]).toEqual(["approvals", "money", "cockpit", "cockpit"]);
  });

  it("counts what waits on its badge, and never says 0 for a queue that was not read", () => {
    expect(approvalsBadge({ approvals: { queues: queues(), waiting: 7 }, isError: false })).toBe("7");
    expect(approvalsBadge({ approvals: { queues: queues(), waiting: 0 }, isError: false })).toBeNull();
    expect(approvalsBadge({ approvals: { queues: queues({ margin: null }), waiting: 3 }, isError: false })).toBe("3+");
    expect(approvalsBadge({ approvals: { queues: queues({ margin: null }), waiting: 0 }, isError: false })).toBe("–");
    expect([approvalsBadge({ approvals: null, isError: true }), approvalsBadge({ approvals: null, isError: false })]).toEqual(["–", null]);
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
