import { describe, expect, it, vi } from "vitest";
import { APIError, ErrCode } from "@/lib/api";
import { confirmedNotChosen, fittingPicks, notLinked, refusedForGood, refusedHere, writeOrLookAgain } from "./masterJobLink";

const refusal = (reason: string, code = ErrCode.FailedPrecondition) =>
  new APIError(400, { code, message: "refused", details: { notLinked: { reason, shipments: [{ id: "a", jobNumber: "CZLCL1" }] } } });

describe("a refused link", () => {
  it("names the shipments it is about", () => {
    expect(notLinked(refusal("cancelled"))).toEqual({ reason: "cancelled", shipments: [{ id: "a", jobNumber: "CZLCL1" }] });
    expect(notLinked(new TypeError("Failed to fetch"))).toBeNull();
    expect(notLinked(new APIError(400, { code: ErrCode.InvalidArgument, message: "no" }))).toBeNull();
  });

  it("unticks only the deleted ones, those not the user's and those a colleague put on another master job (faults 102, 106; MJ31 37)", () => {
    expect(refusedForGood(refusal("deleted", ErrCode.NotFound))).toEqual(["a"]);
    expect(refusedForGood(refusal("not_allowed", ErrCode.PermissionDenied))).toEqual(["a"]);
    expect(refusedForGood(refusal("moved"))).toEqual(["a"]);
    for (const reason of ["cancelled", "short_shipped", "does_not_fit", "invoiced"]) expect(refusedForGood(refusal(reason))).toEqual([]);
  });

  it("unticks on a certain master job also those that don't belong on it, or they were refused each time (MJ31 fault 39)", () => {
    for (const reason of ["does_not_fit", "deleted", "moved", "not_allowed"]) expect(refusedHere(refusal(reason))).toEqual(["a"]);
    for (const reason of ["cancelled", "short_shipped", "invoiced"]) expect(refusedHere(refusal(reason))).toEqual([]);
  });

  it("never leaves out a confirmed cancelled shipment without a word (retest of 114)", () => {
    const confirmed = [{ id: "a", jobNumber: "CZLCL1" }, { id: "b", jobNumber: "CZLCL2" }];
    expect(confirmedNotChosen(confirmed, ["a", "b", "c"])).toBeNull();
    expect(confirmedNotChosen([], [])).toBeNull();
    expect(confirmedNotChosen(confirmed, ["a"])).toContain("CZLCL2 can no longer be linked here");
  });
});

describe("a write whose answer was lost (fault 220)", () => {
  const lost = new TypeError("Failed to fetch");
  it("stands when it is found there, and fails with its own error when not or when nobody can tell", async () => {
    await expect(writeOrLookAgain(() => Promise.reject(lost), async () => "on", (now) => now === "on")).resolves.toBe("on");
    await expect(writeOrLookAgain(() => Promise.reject(lost), async () => "off", (now) => now === "on")).rejects.toBe(lost);
    await expect(writeOrLookAgain(() => Promise.reject(lost), () => Promise.reject(new Error("x")), () => true)).rejects.toBe(lost);
  });
  it("is not looked for when the server refused it", async () => {
    const read = vi.fn();
    const refused = refusal("invoiced");
    await expect(writeOrLookAgain(() => Promise.reject(refused), read, () => true)).rejects.toBe(refused);
    expect(read).not.toHaveBeenCalled();
  });
});

describe("the ticked shipments that go on a master job together", () => {
  const none = { kind: [], mode: [] };
  const lcl = { id: "l", loadType: "Consolidation", freightMode: "Sea Freight" };
  const fcl = { id: "f", loadType: "Full Load", freightMode: "Sea Freight" };
  const rail = { id: "r", loadType: "Consolidation", freightMode: "Rail Freight" };
  const blank = { id: "b", loadType: "", freightMode: "" };

  it("follow the first ticked one on an empty master job", () => {
    expect(fittingPicks({}, none, [blank, lcl, fcl, rail])).toEqual({ kind: "Consolidation", mode: "Sea Freight", chosen: [blank, lcl] });
  });
  it("follow the master job, else the shipments on it", () => {
    expect(fittingPicks({ loadType: "Full Load" }, none, [lcl, fcl]).chosen).toEqual([fcl]);
    expect(fittingPicks({}, { kind: [fcl], mode: [fcl] }, [lcl, fcl]).chosen).toEqual([fcl]);
    expect(fittingPicks({}, { kind: [fcl, lcl], mode: [] }, [lcl, blank]).chosen).toEqual([blank]);
  });
});
