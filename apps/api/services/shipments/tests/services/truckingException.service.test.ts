import { beforeEach, describe, expect, it, vi } from "vitest";

// An exception recorded in Trucking reaching its job (Owl Council 3, S5): a damage or shortage on its claims
// file, then the line in its chat - once per exception. Run against stand-ins for the claims and chat services.
const claimService = vi.hoisted(() => ({ truckingCargoClaim: vi.fn() }));
const commentService = vi.hoisted(() => ({ truckingExceptionTold: vi.fn(), postTruckingExceptionNotice: vi.fn() }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../services/claim.service", () => ({ claimService }));
vi.mock("../../services/comment.service", () => ({ commentService }));

import { cargoStateOf, truckingExceptionToJob } from "../../services/truckingException.service";

const EXCEPTION = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c0a";
const actor = { userID: "u-dispatch", companyID: "c1", role: "user" };
const req = (over = {}) => ({ shipmentId: "s1", exceptionId: EXCEPTION, kind: "DAMAGE", failedReason: null, label: "Damage", consignmentRef: "TCZ2026000017", pieces: 2, note: " crushed ", ...over });

beforeEach(() => {
  vi.clearAllMocks();
  commentService.truckingExceptionTold.mockResolvedValue(false);
  commentService.postTruckingExceptionNotice.mockResolvedValue(true);
  claimService.truckingCargoClaim.mockResolvedValue({ claimId: "k1", opened: true });
});

describe("an exception from Trucking on its job", () => {
  it("a damage opens the job's cargo claim, then the chat says so", async () => {
    expect(await truckingExceptionToJob(actor, req())).toEqual({ posted: true, claimId: "k1", claimOpened: true });
    expect(claimService.truckingCargoClaim).toHaveBeenCalledWith(
      actor,
      { truckingExceptionId: EXCEPTION, shipmentId: "s1", cargoState: "Damaged", note: "Damage on TCZ2026000017, 2 colli: crushed" },
      false,
    );
    expect(commentService.postTruckingExceptionNotice).toHaveBeenCalledWith(
      "s1",
      "c1",
      "u-dispatch",
      { kind: "DAMAGE", label: "Damage", consignmentRef: "TCZ2026000017", pieces: 2, note: " crushed ", claim: "opened" },
      EXCEPTION,
    );
  });

  it("joined to the job's open claim, the chat says that; a waiting time opens no claim", async () => {
    claimService.truckingCargoClaim.mockResolvedValueOnce({ claimId: "open-one", opened: false });
    expect(await truckingExceptionToJob(actor, req({ kind: "SHORTAGE", label: "Shortage" }))).toEqual({ posted: true, claimId: "open-one", claimOpened: false });
    expect(commentService.postTruckingExceptionNotice.mock.calls[0]![3]).toMatchObject({ claim: "joined" });
    claimService.truckingCargoClaim.mockClear();
    expect(await truckingExceptionToJob(actor, req({ kind: "WAITING_TIME", label: "Waiting time 45 min", pieces: null }))).toEqual({ posted: true, claimId: null, claimOpened: false });
    expect(claimService.truckingCargoClaim).not.toHaveBeenCalled();
  });

  it("a send repeated posts nothing more and answers with the claim it is on", async () => {
    commentService.truckingExceptionTold.mockResolvedValue(true);
    expect(await truckingExceptionToJob(actor, req())).toEqual({ posted: false, claimId: "k1", claimOpened: true });
    expect(claimService.truckingCargoClaim.mock.calls[0]![2]).toBe(true);
    expect(commentService.postTruckingExceptionNotice).not.toHaveBeenCalled();
  });

  it("goods refused as damaged count as a damage; an unknown kind or a bad id is refused", async () => {
    expect(cargoStateOf("FAILED_DELIVERY", "REFUSED_DAMAGED")).toBe("Damaged");
    expect(cargoStateOf("FAILED_DELIVERY", "CLOSED")).toBeNull();
    expect(cargoStateOf("SHORTAGE", null)).toBe("Incomplete");
    expect(cargoStateOf("OVERAGE", null)).toBeNull();
    await expect(truckingExceptionToJob(actor, req({ kind: "LOST" }))).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(truckingExceptionToJob(actor, req({ exceptionId: "x" }))).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(truckingExceptionToJob(actor, req({ pieces: 1.5 }))).rejects.toMatchObject({ code: "invalid_argument" });
    expect(commentService.postTruckingExceptionNotice).not.toHaveBeenCalled();
  });
});
