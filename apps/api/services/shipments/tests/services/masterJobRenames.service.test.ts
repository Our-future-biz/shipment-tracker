import { beforeEach, describe, expect, it, vi } from "vitest";

// The container numbers corrected on a master job, passed on to Invoicing's cost lines after the write's commit.
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const renameCosts = vi.hoisted(() => vi.fn());
vi.mock("~encore/clients", () => ({ invoicing: { _internalRenameMasterJobContainers: renameCosts } }));
const plan = vi.hoisted(() => ({ renumber: vi.fn() }));
vi.mock("../../repositories/masterJobPlannedContainer.repository", () => ({ masterJobPlannedContainerRepository: plan }));
const outbox = vi.hoisted(() => ({ enqueue: vi.fn(), claimDue: vi.fn(), markSent: vi.fn(), markRetry: vi.fn(), markFailed: vi.fn() }));
vi.mock("../../repositories/masterJobRenameOutbox.repository", () => ({ masterJobRenameOutboxRepository: outbox }));
vi.mock("../../../../lib/outbox/shipmentUpdateAs", () => ({ actingAuthNow: vi.fn() }));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: vi.fn(async (companyId: string) => ({ userID: "svc", companyID: companyId, role: "user" })) }));

import { APIError } from "../../../../lib/tests/encoreApi.stub";
import { actingAuthNow } from "../../../../lib/outbox/shipmentUpdateAs";
import { deliverContainerRenames, renameContainersInTurn } from "../../services/masterJobRenames.service";

const TX = {} as never;
const MJ = { id: "mj1", companyId: "c1" };
const JAN = { userID: "jan", companyID: "c1", role: "user" };
const row = { id: "change-1", companyId: "c1", masterJobId: "mj1", renames: [{ from: "MSKU1234565", to: "TCLU1234568" }], actingUserId: "jan", actingRole: "user", attempts: 1, createdAt: new Date("2026-12-30T08:00:00Z") };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(actingAuthNow).mockResolvedValue(JAN);
  renameCosts.mockResolvedValue(undefined);
  outbox.claimDue.mockReset().mockResolvedValueOnce([row]).mockResolvedValue([]);
});

describe("a corrected container number", () => {
  it("goes to the plan and is owed to Invoicing in the turn that corrects it; no correction owes nothing", async () => {
    expect(await renameContainersInTurn(TX, MJ, new Map(), { userId: "jan" })).toBe(false);
    expect([plan.renumber, outbox.enqueue].map((f) => f.mock.calls.length)).toEqual([0, 0]);
    const renamed = new Map([["TCLU1234568", "MSKU1234565"]]);
    expect(await renameContainersInTurn(TX, MJ, renamed, { userId: "jan", role: "user" })).toBe(true);
    expect(plan.renumber).toHaveBeenCalledWith(TX, "mj1", "c1", renamed);
    expect(outbox.enqueue).toHaveBeenCalledWith(TX, { companyId: "c1", masterJobId: "mj1", renames: row.renames, actingUserId: "jan", actingRole: "user" });
  });

  it("is sent as who corrected it, under the change's own id, and as the app once they left", async () => {
    await deliverContainerRenames("mj1");
    expect(outbox.claimDue).toHaveBeenCalledWith(expect.any(Number), "mj1");
    expect(renameCosts).toHaveBeenCalledExactlyOnceWith({ companyId: "c1", masterJobId: "mj1", changeId: "change-1", correctedAt: "2026-12-30T08:00:00.000Z", renames: row.renames }, { authData: JAN });
    expect(outbox.markSent).toHaveBeenCalledWith("change-1", 1);
    vi.mocked(actingAuthNow).mockRejectedValue(APIError.permissionDenied("gone"));
    outbox.claimDue.mockResolvedValueOnce([row]);
    await deliverContainerRenames();
    expect(renameCosts.mock.calls[1]![1]).toMatchObject({ authData: { userID: "svc" } });
  });

  it("is never given up: a refusal that is no passing fault is tried again too, so a later one can't overtake it", async () => {
    renameCosts.mockRejectedValue(APIError.notFound("no master job"));
    await deliverContainerRenames("mj1");
    expect(outbox.markRetry).toHaveBeenCalledWith("change-1", 1, expect.any(String), expect.any(Date));
    expect(outbox.markFailed).not.toHaveBeenCalled();
    expect(outbox.markSent).not.toHaveBeenCalled();
  });
});
