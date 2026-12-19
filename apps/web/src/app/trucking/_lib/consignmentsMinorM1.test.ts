import { describe, expect, it } from "vitest";
import type { ConsignmentDetail, TripDetail } from "@/hooks/useTruckingConsignments";
import { consignmentActions, consignmentLifecycle } from "./consignments";

// Minor bugs of the system-28 mock-test run: consignments (developer M1).

const NO_STAMPS = { confirmed: null, pickedUp: null, delivered: null, podReceived: null };
const MANAGER = { canCancel: true, canApproveMargin: true, ownMargin: false, canVoidStamp: true, canVoidConfirmation: true, canReturn: false };

describe("cancelled-consignment-loses-trip", () => {
  const base = { createdAt: "2026-10-14T08:00:00Z", stamps: NO_STAMPS, tripId: null, podReceivedAt: null } as Pick<ConsignmentDetail, "createdAt" | "stamps" | "tripId" | "podReceivedAt">;

  it("keeps Planned and Ordered done for the trip it was cancelled with", () => {
    const order = { transportOrder: { sentAt: "2026-10-14T10:00:00Z", confirmedAt: null } as TripDetail["transportOrder"] };
    const l = consignmentLifecycle({ ...base, status: "CANCELLED", lastTripId: "t" }, order);
    expect(l.steps.filter((s) => s.done).map((s) => s.stage)).toEqual(["BOOKED", "PLANNED", "ORDERED"]);
  });

  it("marks every step before the furthest one it reached as done", () => {
    const l = consignmentLifecycle({ ...base, status: "CANCELLED", stamps: { ...NO_STAMPS, confirmed: { at: "2026-10-15T09:00:00Z", by: "Eva" } } });
    expect(l.steps.filter((s) => s.done).map((s) => s.stage)).toEqual(["BOOKED", "PLANNED", "ORDERED", "CONFIRMED"]);
    expect(l.steps.find((s) => s.stage === "CONFIRMED")?.at).toBe("2026-10-15T09:00:00Z");
  });
});

describe("ltl-cancel-reason-at-hub", () => {
  it("says At our warehouse for goods the customer brought in", () => {
    const c = { status: "AT_HUB" as const, tripId: null, belowFloor: false, marginApproved: false, marginRefused: false, permissions: { ...MANAGER, canCancel: false }, scope: "LTL" as const, selfDelivered: true };
    expect(consignmentActions(c, null, false).cancel).toEqual({ allowed: false, reason: "At our warehouse — it can no longer be cancelled" });
  });
});
