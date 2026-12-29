import { describe, expect, it } from "vitest";
import { agentPath } from "@/lib/agentAccount";
import { agentMissingWords, agentSailingHref, agentsOf, agentShown, noAgentSailings } from "./agentPortal";

describe("the agent portal", () => {
  it("links a sailing inside the only part of the app an agent may open", () => {
    expect(agentPath(agentSailingHref("s1"))).toBe(true);
    expect(agentSailingHref("s1", "a1")).toBe("/co-loading/agent/s1?agent=a1");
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
});
