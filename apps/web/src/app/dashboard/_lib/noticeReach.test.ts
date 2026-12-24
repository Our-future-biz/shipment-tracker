import { describe, expect, it } from "vitest";
import type { Branch } from "@/hooks/useOrgUnits";
import { noticeReach } from "./noticeReach";

const branch = (id: string, countryCode: string): Branch => ({ id, name: id, country: countryCode, countryCode, locationId: null, city: null });
const BRANCHES = [branch("brno", "CZ"), branch("munich", "DE")];
const user = (id: string, departmentId: string | null, branchId: string | null, role = "user") => ({ id, role, departmentId, branchId });
const USERS = [user("author", "sales", "munich", "manager"), user("jana", "fcl", "brno"), user("petr", "lcl", null), user("hand", "store", "brno", "warehouse")];
const reach = (audience: { countryCodes?: string[]; branchIds?: string[]; departmentIds?: string[] }) =>
  noticeReach({ countryCodes: [], branchIds: [], departmentIds: [], ...audience }, "author", USERS, BRANCHES);

describe("noticeReach: whether a new notice reaches anybody", () => {
  it("finds the colleagues every chosen part fits, a user's country being their branch's", () => {
    expect(reach({ countryCodes: ["CZ"], departmentIds: ["fcl"] })).toEqual({ nobody: false, empty: [] });
    expect(reach({ departmentIds: ["lcl"] })).toEqual({ nobody: false, empty: [] });
    expect(reach({})).toEqual({ nobody: false, empty: [] });
  });

  it("says nobody for an empty department, and for a branch and department no one is in at once", () => {
    expect(reach({ departmentIds: ["air"] }).nobody).toBe(true);
    expect(reach({ branchIds: ["brno"], departmentIds: ["lcl"] }).nobody).toBe(true);
  });

  it("names a part that adds nobody: Germany beside a branch in Czechia", () => {
    expect(reach({ countryCodes: ["CZ", "DE"], branchIds: ["brno"] })).toEqual({ nobody: false, empty: ["DE"] });
    expect(reach({ departmentIds: ["fcl", "air"] })).toEqual({ nobody: false, empty: ["air"] });
  });

  it("does not count the author or a warehouse account, which has no noticeboard", () => {
    expect(reach({ countryCodes: ["DE"] }).nobody).toBe(true);
    expect(reach({ departmentIds: ["store"] }).nobody).toBe(true);
  });

  it("does not place a user whose branch is no longer there", () => {
    expect(noticeReach({ countryCodes: ["CZ"], branchIds: [], departmentIds: [] }, "author", USERS, []).nobody).toBe(true);
  });
});
