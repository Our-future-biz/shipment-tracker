import { beforeEach, describe, expect, it, vi } from "vitest";

// Which PODs the customer's page offers (Owl Council 3, S5): the ones Trucking stands behind, as the job's files.
const trucking = vi.hoisted(() => ({ _internalCustomerPods: vi.fn() }));
const files = vi.hoisted(() => ({ bySourceRefs: vi.fn() }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({ trucking }));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: vi.fn(async (companyId: string) => ({ userID: "svc", companyID: companyId, role: "admin" })) }));
vi.mock("../../repositories/shipmentAttachment.repository", () => ({ shipmentAttachmentRepository: files }));

import { customerPodsOf } from "../../services/customerPods";

beforeEach(() => vi.clearAllMocks());

describe("the PODs the customer's page offers", () => {
  it("asks Trucking as the company's service identity and gives the job's files of them", async () => {
    trucking._internalCustomerPods.mockResolvedValue({
      pods: [
        { sha256: "aaa", fileName: "pod.pdf", consignmentRef: "TCZ1", deliveredAt: "2026-11-09T10:00:00.000Z" },
        { sha256: "bbb", fileName: "pod2.pdf", consignmentRef: "TCZ2", deliveredAt: null },
      ],
    });
    // The second file has not reached the job yet: it is left out.
    files.bySourceRefs.mockResolvedValue([{ id: "f1", sourceRef: "trucking:aaa", fileName: "pod.pdf", fileType: "application/pdf", storageKey: "s/1" }]);
    expect(await customerPodsOf("s1", "c1")).toEqual([{ id: "f1", fileName: "pod.pdf", fileType: "application/pdf", storageKey: "s/1", deliveredAt: "2026-11-09T10:00:00.000Z" }]);
    expect(trucking._internalCustomerPods).toHaveBeenCalledWith({ shipmentId: "s1" }, { authData: { userID: "svc", companyID: "c1", role: "admin" } });
    expect(files.bySourceRefs).toHaveBeenCalledWith("s1", "c1", ["trucking:aaa", "trucking:bbb"]);
  });

  it("offers none when Trucking has none or can't be asked - the page never fails for it", async () => {
    trucking._internalCustomerPods.mockResolvedValueOnce({ pods: [] });
    expect(await customerPodsOf("s1", "c1")).toEqual([]);
    expect(files.bySourceRefs).not.toHaveBeenCalled();
    trucking._internalCustomerPods.mockRejectedValueOnce(new Error("down"));
    expect(await customerPodsOf("s1", "c1")).toEqual([]);
  });
});
