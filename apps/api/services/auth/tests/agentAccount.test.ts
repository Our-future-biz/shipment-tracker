import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/config", () => ({ secret: () => () => "test-secret" }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => null }));
vi.mock("../services/announcement.service", () => ({ announcementService: { waiveEarlier: vi.fn() } }));
const customers = vi.hoisted(() => ({ _internalCompaniesWithRole: vi.fn() }));
vi.mock("~encore/clients", () => ({ customers }));
const users = vi.hoisted(() => ({
  getByIdInCompany: vi.fn(),
  softDeleteInCompany: vi.fn(async () => true),
  clearReportsTo: vi.fn(),
  findByEmail: vi.fn(async () => null),
  updateInCompany: vi.fn(),
  create: vi.fn(),
}));
vi.mock("../repositories/user.repository", () => ({ userRepository: users }));
vi.mock("../repositories/company.repository", () => ({ companyRepository: {} }));
vi.mock("../repositories/orgUnit.repository", () => ({ departmentRepository: {}, branchRepository: {}, inOrgUnitTurn: vi.fn() }));
vi.mock("../repositories/loginThrottle.repository", () => ({ loginThrottleRepository: {} }));

import { AGENT_COMPANY_NEEDED, AGENT_COMPANY_UNKNOWN, AGENT_ROLE_FIXED, authService } from "../services/auth.service";

const CO = "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a02";
const OTHER_CO = "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a03";
const WAITING = "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a04";
const manager = { userID: "m1", role: "manager" };
const admin = { userID: "a1", role: "admin" };
const wanted = { email: "agent@agency.example", password: "a-long-test-value", displayName: "Agent", role: "agent", agentCustomerId: CO };
const agentRow = { id: "ag1", companyId: "c1", email: wanted.email, displayName: "Agent", role: "agent", departmentId: null, branchId: null, reportsToUserId: null, agentCustomerId: CO };
const userRow = { ...agentRow, id: "u2", role: "user", agentCustomerId: null };

beforeEach(() => {
  vi.clearAllMocks();
  users.findByEmail.mockResolvedValue(null);
  users.softDeleteInCompany.mockResolvedValue(true);
  users.create.mockImplementation(async (row: object) => ({ id: "new", departmentId: null, branchId: null, reportsToUserId: null, ...row }));
  users.updateInCompany.mockImplementation(async (id: string, companyId: string, patch: object) => ({ ...agentRow, id, companyId, ...patch }));
  // The handling agents of the Customer Database: CO approved, WAITING not yet. OTHER_CO is none.
  customers._internalCompaniesWithRole.mockImplementation(async ({ ids }: { ids: string[] }) => ({
    companies: [{ id: CO, approvalStatus: "" }, { id: WAITING, approvalStatus: "pending" }].filter((c) => ids.includes(c.id)),
  }));
});

describe("a handling agent's account", () => {
  it("tells its own company to the portal, in the company it belongs to; nobody else has one", async () => {
    users.getByIdInCompany.mockResolvedValueOnce(agentRow);
    await expect(authService.agentCompanyOf("c1", "ag1")).resolves.toBe(CO);
    expect(users.getByIdInCompany).toHaveBeenCalledWith("ag1", "c1");
    users.getByIdInCompany.mockResolvedValueOnce(userRow);
    await expect(authService.agentCompanyOf("c1", "u2")).resolves.toBeNull();
    users.getByIdInCompany.mockResolvedValueOnce(null);
    await expect(authService.agentCompanyOf("c2", "ag1")).resolves.toBeNull();
  });

  it("is made by a manager as by an admin, tied to a handling agent of the Customer Database of the company it is made in", async () => {
    for (const actor of [manager, admin]) {
      await expect(authService.createUser("c1", actor, wanted)).resolves.toMatchObject({ role: "agent", agentCustomerId: CO });
    }
    expect(customers._internalCompaniesWithRole).toHaveBeenCalledWith({ role: "handling_agent", ids: [CO] }, { authData: { userID: "", companyID: "c1", role: "user" } });
  });

  it("is refused without its company, or with one that is no approved handling agent in the Customer Database", async () => {
    await expect(authService.createUser("c1", admin, { ...wanted, agentCustomerId: undefined })).rejects.toThrow(AGENT_COMPANY_NEEDED);
    await expect(authService.createUser("c1", admin, { ...wanted, agentCustomerId: "abc" })).rejects.toThrow(AGENT_COMPANY_UNKNOWN);
    await expect(authService.createUser("c1", admin, { ...wanted, agentCustomerId: OTHER_CO })).rejects.toThrow(AGENT_COMPANY_UNKNOWN);
    await expect(authService.createUser("c1", admin, { ...wanted, agentCustomerId: WAITING })).rejects.toThrow(AGENT_COMPANY_UNKNOWN);
    expect(users.create).not.toHaveBeenCalled();
  });

  it("has no department, branch or manager, and nobody else has an agent's company", async () => {
    await expect(authService.createUser("c1", admin, { ...wanted, departmentId: "d1" })).rejects.toThrow("no department, branch or manager");
    await expect(authService.createUser("c1", admin, { ...wanted, role: "user" })).rejects.toThrow("Only an agent's account");
    users.getByIdInCompany.mockResolvedValue(agentRow);
    await expect(authService.updateUser("ag1", "c1", admin, { reportsToUserId: "m1" })).rejects.toThrow("no department, branch or manager");
    users.getByIdInCompany.mockResolvedValue(userRow);
    await expect(authService.updateUser("u2", "c1", admin, { agentCustomerId: CO })).rejects.toThrow("Only an agent's account");
    expect(users.updateInCompany).not.toHaveBeenCalled();
  });

  it("is changed and deactivated by a manager too, but keeps a company", async () => {
    users.getByIdInCompany.mockResolvedValue(agentRow);
    await expect(authService.updateUser("ag1", "c1", manager, { displayName: "New name" })).resolves.toMatchObject({ displayName: "New name", agentCustomerId: CO });
    await expect(authService.updateUser("ag1", "c1", manager, { agentCustomerId: null })).rejects.toThrow(AGENT_COMPANY_NEEDED);
    await expect(authService.deactivateUser("ag1", "c1", manager)).resolves.toBeUndefined();
  });

  it("moves only to an approved handling agent, and is still edited when its own company has lost the role", async () => {
    users.getByIdInCompany.mockResolvedValue({ ...agentRow, agentCustomerId: OTHER_CO });
    await expect(authService.updateUser("ag1", "c1", admin, { agentCustomerId: WAITING })).rejects.toThrow(AGENT_COMPANY_UNKNOWN);
    expect(users.updateInCompany).not.toHaveBeenCalled();
    await expect(authService.updateUser("ag1", "c1", admin, { displayName: "New name", agentCustomerId: OTHER_CO })).resolves.toMatchObject({ displayName: "New name" });
    expect(users.updateInCompany.mock.calls.at(-1)?.[2]).not.toHaveProperty("agentCustomerId");
    await expect(authService.updateUser("ag1", "c1", admin, { agentCustomerId: CO })).resolves.toMatchObject({ agentCustomerId: CO });
  });

  it("never becomes a colleague's account, nor a colleague's one an agent's", async () => {
    users.getByIdInCompany.mockResolvedValue(agentRow);
    await expect(authService.updateUser("ag1", "c1", admin, { role: "admin" })).rejects.toThrow(AGENT_ROLE_FIXED);
    users.getByIdInCompany.mockResolvedValue(userRow);
    await expect(authService.updateUser("u2", "c1", admin, { role: "agent", agentCustomerId: CO })).rejects.toThrow(AGENT_ROLE_FIXED);
    expect(users.updateInCompany).not.toHaveBeenCalled();
  });

  it("leaves a manager's other limits as they were", async () => {
    for (const role of ["admin", "manager", "warehouse"]) {
      await expect(authService.createUser("c1", manager, { ...wanted, role, agentCustomerId: undefined })).rejects.toThrow("Only admins can assign");
      users.getByIdInCompany.mockResolvedValue({ ...userRow, role });
      await expect(authService.updateUser("u2", "c1", manager, { displayName: "X" })).rejects.toThrow("standard users and agents");
      await expect(authService.deactivateUser("u2", "c1", manager)).rejects.toThrow("standard users and agents");
    }
  });
});
