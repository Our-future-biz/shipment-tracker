import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
const auth = vi.hoisted(() => ({ usersList: vi.fn(), departmentList: vi.fn() }));
vi.mock("~encore/clients", () => ({ auth }));

import type { Actor } from "../../../../lib/rbac";
import { salesPermissionsService } from "../../services/salesPermissions.service";

const actor = (role: string): Actor => ({ userID: "user-1", companyID: "company-1", role });
const inDepartment = (name: string | null) => {
  auth.usersList.mockResolvedValue({ users: [{ id: "user-1", email: "user@local.test", departmentId: name === null ? null : "d1" }] });
  auth.departmentList.mockResolvedValue({ departments: [{ id: "d1", name }] });
};
beforeEach(() => {
  vi.clearAllMocks();
  inDepartment(null);
});

describe("the Job Profit flag", () => {
  it("is all for a manager, beside what the role tells, without asking for the department", async () => {
    await expect(salesPermissionsService.get(actor("manager"))).resolves.toEqual({ canManageSales: true, canEditTerms: true, canEditCompanyDetails: true, jobProfit: "all" });
    expect(auth.usersList).not.toHaveBeenCalled();
  });

  it("is own for a user of a Sales department, none for any other user", async () => {
    inDepartment("Sales CZ");
    expect((await salesPermissionsService.get(actor("user"))).jobProfit).toBe("own");
    for (const department of ["Operations", null]) {
      inDepartment(department);
      expect((await salesPermissionsService.get(actor("user"))).jobProfit).toBe("none");
    }
  });

  it("is none while the department can't be read, and the rest is still told", async () => {
    auth.usersList.mockRejectedValue(new Error("auth is down"));
    await expect(salesPermissionsService.get(actor("user"))).resolves.toEqual({ canManageSales: false, canEditTerms: false, canEditCompanyDetails: false, jobProfit: "none" });
  });
});
