import { beforeEach, describe, expect, it, vi } from "vitest";

// Encore drops what a request type does not name, and vitest runs without Encore: that both updates take
// the same fields is read from the source.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = vi.hoisted(() => ({ userID: "root", companyID: "home", role: "superadmin" }));
vi.mock("encore.dev/api", () => ({ api: (_options: unknown, handler: unknown) => handler }));
vi.mock("../../../lib/rbac", () => ({ requireRole: () => root }));
const service = vi.hoisted(() => ({ updateUser: vi.fn(async () => ({ id: "u1" })) }));
vi.mock("../services/auth.service", () => ({ authService: service }));

import { companyUserUpdate } from "../controllers/companyUsers.controller";

const fields = (file: string, name: string) => {
  const source = readFileSync(join(__dirname, "../controllers", file), "utf8");
  const body = source.split(`interface ${name} {`)[1]!.split("\n}")[0]!;
  return [...body.matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]!).sort();
};

beforeEach(() => vi.clearAllMocks());

describe("a superadmin changing a user of a company", () => {
  it("may change all that the company's own admin may, Reports to included (OR30-0830)", () => {
    const own = fields("userUpdate.controller.ts", "UserUpdateRequest");
    expect(own).toContain("reportsToUserId");
    expect(fields("companyUsers.controller.ts", "CompanyUserUpdateRequest")).toEqual([...own, "companyId"].sort());
  });

  it("hands Reports to on for the company named, null to clear it", async () => {
    await companyUserUpdate({ companyId: "c1", id: "u1", reportsToUserId: null });
    expect(service.updateUser).toHaveBeenCalledWith("u1", "c1", root, { reportsToUserId: null });
  });
});
