import { describe, expect, it } from "vitest";
import { noShowState, noShowTripLabel } from "./exceptions";
import { PROMISE_CAUSE_OPTIONS, promiseCauseText } from "./promise";
import { WORKLIST_PAGE, badgeListRequest } from "./tabs";
import { orderCopyText } from "./transportOrder";

// Test Council system-26, fix step 3, the desk (slices S9 and S13): what the screens say, without React.

describe("which haulier a no-show names (Test Council S9-04)", () => {
  const a = { tripId: "t1", ref: "LCZ2026000001", haulierName: "Bravo Trans", day: "2026-11-30", live: false, cancelledAt: "2026-11-30T09:00:00.000Z" };
  const b = { tripId: "t2", ref: "LCZ2026000002", haulierName: "Charlie Sped", day: "2026-11-30", live: true, cancelledAt: null };

  it("names the only haulier that was ordered - also one taken off before - and sends its trip", () => {
    expect(noShowState({ trips: [a], refusal: null }, null)).toEqual({
      text: "Recorded against Bravo Trans (LCZ2026000001, taken off) — it counts on its scorecard.",
      allowed: true,
      tripId: "t1",
      pick: false,
    });
    expect(noShowTripLabel(b)).toBe("Charlie Sped (LCZ2026000002)");
  });

  it("with two ordered it asks which one, and never guesses", () => {
    expect(noShowState({ trips: [b, a], refusal: null }, null)).toMatchObject({ allowed: false, pick: true, tripId: null });
    expect(noShowState({ trips: [b, a], refusal: null }, "t1")).toMatchObject({ allowed: true, pick: true, tripId: "t1", text: expect.stringContaining("Bravo Trans") });
  });

  it("says why none can be recorded", () => {
    expect(noShowState({ trips: [], refusal: "The goods are picked up: the haulier came" }, null)).toMatchObject({ allowed: false, text: "The goods are picked up: the haulier came" });
    expect(noShowState({ trips: [], refusal: null }, null)).toMatchObject({ allowed: false, text: "No haulier was ordered to come" });
  });
});

describe("who asked for the move (Test Council S9-Q1)", () => {
  it("offers the four causes and says what a move did to the first promise", () => {
    expect(PROMISE_CAUSE_OPTIONS.map((o) => o.value)).toEqual(["CUSTOMER", "US", "HAULIER", "CORRECTION"]);
    expect(promiseCauseText({ cause: "CUSTOMER", resetsFirst: true })).toBe("the customer asked · new first promise");
    expect(promiseCauseText({ cause: "US", resetsFirst: false })).toBe("us");
    // A move from before causes were kept says nothing.
    expect(promiseCauseText({})).toBe("");
  });
});

describe("the Trucking tab's badge (Test Council S9-14)", () => {
  it("asks what the Consignments tab's first page asks on that tab - one read for both - and one row elsewhere", () => {
    expect(badgeListRequest("consignments")).toEqual({ page: 1, pageSize: WORKLIST_PAGE });
    expect(badgeListRequest("trips")).toEqual({ page: 1, pageSize: 1 });
  });
});

describe("a copy of an order sent (Test Council S9-12, S9-13)", () => {
  const copy = { at: "2026-11-30T08:00:00.000Z", by: "Jana", sizeBytes: 2048, sha256: "a".repeat(64), sentSha256: "b".repeat(64), kept: true };

  it("shows the fingerprint of the PDF the haulier received beside the copy's own", () => {
    const text = orderCopyText(copy);
    expect(text).toContain("sent PDF SHA-256 bbbbbbbbbbbb…");
    expect(text).toContain("this copy SHA-256 aaaaaaaaaaaa…");
    // An order sent before the sent PDF's fingerprint was kept shows the copy's alone.
    expect(orderCopyText({ ...copy, sentSha256: null })).not.toContain("sent PDF");
  });

  it("says when the copy could not be kept", () => {
    expect(orderCopyText({ ...copy, kept: false })).toContain("the documents store did not answer when it was sent");
  });
});

describe("the delivery time shown with the check of a haulier's POD (Test Council S9-Q3)", () => {
  it("is shown for a POD the haulier uploaded, to compare with what the POD says; not for one our team uploaded", async () => {
    const { deliveryToConfirmText } = await import("./podCheck");
    const delivered = { at: "2026-12-01T08:30:00.000Z", by: "Bravo Trans (haulier)" };
    const text = deliveryToConfirmText({ source: "HAULIER" }, delivered);
    expect(text).toContain("stamped by Bravo Trans (haulier)");
    expect(text).toContain("counts on the haulier's “Delivered on time” once the POD is checked");
    expect(deliveryToConfirmText({ source: "USER" }, delivered)).toBeNull();
    expect(deliveryToConfirmText({ source: "HAULIER" }, null)).toBeNull();
  });
});
