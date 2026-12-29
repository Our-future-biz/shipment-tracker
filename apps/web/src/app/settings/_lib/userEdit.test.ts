import { describe, expect, it } from "vitest";
import type { ManagedUser } from "@/hooks/useUserAdmin";
import { userChanges } from "./userEdit";

const jana: ManagedUser = {
  id: "u1",
  companyId: "c1",
  email: "jana@firma.cz",
  displayName: "Jana",
  role: "user",
  departmentId: "fcl",
  branchId: "brno",
  reportsToUserId: "boss",
  agentCustomerId: null,
};
// The dialog as opened.
const opened = { displayName: "Jana", role: "user", password: "", departmentId: "fcl", branchId: "brno", reportsToUserId: "boss" };

describe("userChanges: what an edit of a user sends", () => {
  it("sends only the name when only the name changed, so a colleague's placement stays and a removed unit refuses nothing", () => {
    expect(userChanges(jana, { ...opened, displayName: "Jana Nová" }, true)).toEqual({ displayName: "Jana Nová" });
    expect(userChanges(jana, opened, true)).toEqual({});
  });

  it("sends each part of the placement that changed, null for one cleared", () => {
    expect(userChanges(jana, { ...opened, departmentId: "lcl" }, true)).toEqual({ departmentId: "lcl" });
    expect(userChanges(jana, { ...opened, branchId: undefined, reportsToUserId: undefined }, true)).toEqual({ branchId: null, reportsToUserId: null });
  });

  it("leaves the placement alone where the dialog does not offer it", () => {
    expect(userChanges(jana, { displayName: "Jana", role: "manager", password: "a-new-password" }, false)).toEqual({ role: "manager", password: "a-new-password" });
  });

  it("sends an agent's company when it changed, and never a department, branch or manager", () => {
    const agent: ManagedUser = { ...jana, role: "agent", departmentId: null, branchId: null, reportsToUserId: null, agentCustomerId: "co1" };
    const values = { displayName: "Jana", role: "agent", password: "", agentCustomerId: "co1" };
    expect(userChanges(agent, values, true)).toEqual({});
    expect(userChanges(agent, { ...values, agentCustomerId: "co2", departmentId: "fcl" }, true)).toEqual({ agentCustomerId: "co2" });
    expect(userChanges(jana, { ...opened, agentCustomerId: "co2" }, true)).toEqual({});
  });

  it("clears a name, and does not take a user without one as changed", () => {
    expect(userChanges(jana, { ...opened, displayName: "" }, true)).toEqual({ displayName: "" });
    expect(userChanges({ ...jana, displayName: "" }, { ...opened, displayName: undefined }, true)).toEqual({});
  });
});
