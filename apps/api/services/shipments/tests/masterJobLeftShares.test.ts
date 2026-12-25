import { beforeEach, describe, expect, it, vi } from "vitest";

const { shipmentLeft, logged } = vi.hoisted(() => ({ shipmentLeft: vi.fn(), logged: vi.fn() }));
vi.mock("~encore/clients", () => ({ invoicing: { _internalMasterJobShipmentLeft: shipmentLeft } }));
vi.mock("encore.dev/log", () => ({ default: { error: logged } }));
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { dropSharesOfLeftShipments } from "../lib/masterJobCosts";
import { resplitNotice, type SplitAfterLeaving } from "../lib/masterJobResplit";

beforeEach(() => {
  shipmentLeft.mockReset().mockResolvedValue(undefined);
  logged.mockReset();
});

describe("a shipment that left gives up its shares (fault 240)", () => {
  it("is asked a second time when the first fails, each master job once", async () => {
    shipmentLeft.mockRejectedValueOnce(new Error("unavailable"));
    await dropSharesOfLeftShipments(["m1", "m1", null, "m2"]);
    expect(shipmentLeft.mock.calls.map(([p]) => p.masterJobId)).toEqual(["m1", "m1", "m2"]);
    expect(logged).not.toHaveBeenCalled();
  });

  it("logs one that failed twice and goes on with the others", async () => {
    shipmentLeft.mockRejectedValueOnce(new Error("down")).mockRejectedValueOnce(new Error("down"));
    await dropSharesOfLeftShipments(["m1", "m2"]);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(shipmentLeft).toHaveBeenLastCalledWith({ masterJobId: "m2" });
  });
});

describe("the chat line about a shipment that left (faults 133, 240)", () => {
  const message = (split?: SplitAfterLeaving) =>
    resplitNotice({ id: "s1", jobNumber: "CZLCL1" }, { mczNumber: "MCZ1", personInCharge: "", holidayCover: "" }, [], "u1", split).message;

  it("says what became of its own share", () => {
    expect(message({ stillCarried: [{ shipmentId: "s1" }] })).toContain("It is billed, so it keeps its own share until its invoice is credited");
    expect(message({ leftCarrying: [{ shipmentId: "s1" }] })).toContain("could not be taken off yet");
    expect(message({ stillCarried: [{ shipmentId: "other" }], leftCarrying: [] })).toContain("Its own share was taken off;");
  });

  it("claims nothing it was not told", () => {
    expect(message()).toContain("Its own share is taken off, unless it is billed");
  });
});
