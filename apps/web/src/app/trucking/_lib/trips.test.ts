import { describe, expect, it } from "vitest";
import { eventsNotIn, inTripView, orderStateText, tripViewOf, tripViewStatus } from "./trips";

const TODAY = "2026-10-16";
const trip = (status: string, plannedPickupDate = "2026-10-20") => ({ status, plannedPickupDate }) as Parameters<typeof inTripView>[0];

describe("a consignment's history beside its trip's", () => {
  it("lists an event of both once", () => {
    const e = (id: string) => ({ id }) as Parameters<typeof eventsNotIn>[0][number];
    expect(eventsNotIn([e("a"), e("b"), e("c")], [e("b")]).map((x) => x.id)).toEqual(["a", "c"]);
    expect(eventsNotIn([e("a")], [e("a")])).toEqual([]);
  });
});

describe("trips work queues", () => {
  it("sort trips into Draft, Ordered not confirmed and In transit today", () => {
    const trips = [trip("DRAFT"), trip("ORDERED"), trip("ORDERED", TODAY), trip("CONFIRMED", TODAY), trip("CONFIRMED"), trip("IN_TRANSIT"), trip("DONE", TODAY), trip("CANCELLED", TODAY)];
    const count = (view: Parameters<typeof inTripView>[1]) => trips.filter((t) => inTripView(t, view, TODAY)).length;
    expect([count("draft"), count("notConfirmed"), count("inTransitToday")]).toEqual([1, 2, 3]);
    expect(inTripView(trip("DONE", TODAY), "inTransitToday", TODAY)).toBe(false);
  });

  it("are listed by the server's status filter where one status is the queue, so a cut list misses none of them", () => {
    expect(tripViewStatus("draft")).toBe("DRAFT");
    expect(tripViewStatus("notConfirmed")).toBe("ORDERED");
    expect(tripViewStatus("inTransitToday")).toBeUndefined();
    expect(tripViewStatus(null)).toBeUndefined();
  });

  it("read the queue from the address", () => {
    expect(tripViewOf("notConfirmed")).toBe("notConfirmed");
    expect(tripViewOf("attention")).toBeNull();
    expect(tripViewOf(null)).toBeNull();
  });
});

describe("the transport order's state on the trip card (T4)", () => {
  const when = (iso: string) => iso.slice(0, 10);
  const order = { sentAt: "2026-12-01T08:00:00Z", confirmedAt: null, confirmedVia: null, rejectedAt: null, rejectReason: null };

  it("reads Confirmed after a rejection was followed by a recorded confirmation, naming the rejection", () => {
    const text = orderStateText({ ...order, rejectedAt: "2026-12-01T09:00:00Z", rejectReason: "No truck", confirmedAt: "2026-12-02T10:00:00Z", confirmedVia: "USER" }, when);
    expect(text).toBe("Confirmed 2026-12-02 — recorded by a user (the haulier had rejected it on 2026-12-01)");
  });

  it("reads Rejected, Waiting and Not sent as before", () => {
    expect(orderStateText({ ...order, rejectedAt: "2026-12-01T09:00:00Z", rejectReason: "No truck" }, when)).toBe("Rejected by the haulier 2026-12-01: “No truck”");
    expect(orderStateText(order, when)).toBe("Waiting for the haulier to confirm");
    expect(orderStateText(null, when)).toBe("Not recorded as sent yet");
    expect(orderStateText({ ...order, confirmedAt: "2026-12-02T10:00:00Z", confirmedVia: "LINK" }, when)).toBe("Confirmed 2026-12-02 by the haulier through the link");
  });
});
