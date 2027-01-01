import { describe, expect, it } from "vitest";
import { agentPath, isAgentAccount } from "./agentAccount";
import { boxPlanHref } from "./warehouseHand";
import { onlyHomeOf, sentHomeFrom } from "./onlyHome";

describe("accounts with one part of the app only", () => {
  it("keeps a handling agent in the agent portal, wherever they try to go", () => {
    const agent = { role: "agent" };
    expect(isAgentAccount(agent)).toBe(true);
    expect(onlyHomeOf(agent)).toBe("/co-loading/agent");
    for (const path of ["/dashboard", "/co-loading", "/co-loading/abc", "/co-loading/agents", "/shipments/CZ1", "/settings/users", "/warehouse/floor", "/"]) {
      expect(sentHomeFrom(agent, path), path).toBe("/co-loading/agent");
    }
    for (const path of ["/co-loading/agent", "/co-loading/agent/", "/co-loading/agent/sailing/1"]) {
      expect(agentPath(path), path).toBe(true);
      expect(sentHomeFrom(agent, path), path).toBeNull();
    }
  });

  it("keeps a warehouse hand in floor mode as before, out of the agent portal too", () => {
    expect(sentHomeFrom({ role: "warehouse" }, "/co-loading/agent")).toBe("/warehouse/floor");
    expect(sentHomeFrom({ role: "warehouse" }, "/warehouse/floor/abc")).toBeNull();
    // Of the planner, the plan of one box and nothing else (Council Outlay 19, W7).
    expect(sentHomeFrom({ role: "warehouse" }, boxPlanHref("c1"))).toBeNull();
    for (const path of ["/loading-planner", "/loading-planner/box", "/loading-planner/box/c1/edit", "/loading-planner/abc", "/x/loading-planner/box/c1"]) expect(sentHomeFrom({ role: "warehouse" }, path), path).toBe("/warehouse/floor");
  });

  it("sends nobody else anywhere", () => {
    for (const user of [{ role: "superadmin" }, { role: "admin" }, { role: "manager" }, { role: "user" }, null, undefined]) {
      expect(onlyHomeOf(user)).toBeNull();
      expect(sentHomeFrom(user, "/dashboard")).toBeNull();
    }
  });
});
