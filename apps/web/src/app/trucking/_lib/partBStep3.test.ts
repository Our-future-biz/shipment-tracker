import { describe, expect, it } from "vitest";
import { noShowState, noShowTripLabel } from "./exceptions";
import { PROMISE_CAUSE_OPTIONS, promiseCauseText } from "./promise";
import { switchSaveWarning } from "./switchText";
import { WORKLIST_PAGE, badgeListRequest } from "./tabs";
import { orderCopyText } from "./transportOrder";
import { owedRowLinked } from "../../customers/_lib/supplierOwed";
import { TRUCKING_NOT_OPEN, isTruckingClosed } from "@/hooks/useTruckingAccess";

// Test Council system-26, fix step 3, the desk (slices S9 and S13): what the screens say, without React.

describe("which haulier a no-show names (Test Council S9-04)", () => {
  const a = { tripId: "t1", ref: "LCZ2026000001", haulierName: "Bravo Trans", day: "2026-11-30", live: false, cancelledAt: "2026-11-30T09:00:00.000Z" };
  const b = { tripId: "t2", ref: "LCZ2026000002", haulierName: "Charlie Sped", day: "2026-11-30", live: true, cancelledAt: null };

  it("names the only haulier that was ordered - also one taken off before - and sends its trip", () => {
    expect(noShowState({ trips: [a], refusal: null }, false, null)).toEqual({
      text: "Recorded against Bravo Trans (LCZ2026000001, taken off) — it counts on its scorecard.",
      allowed: true,
      tripId: "t1",
      pick: false,
    });
    expect(noShowTripLabel(b)).toBe("Charlie Sped (LCZ2026000002)");
  });

  it("with two ordered it asks which one, and never guesses", () => {
    expect(noShowState({ trips: [b, a], refusal: null }, false, null)).toMatchObject({ allowed: false, pick: true, tripId: null });
    expect(noShowState({ trips: [b, a], refusal: null }, false, "t1")).toMatchObject({ allowed: true, pick: true, tripId: "t1", text: expect.stringContaining("Bravo Trans") });
  });

  it("says why none can be recorded, and waits while it is not read", () => {
    expect(noShowState({ trips: [], refusal: "The goods are picked up: the haulier came" }, false, null)).toMatchObject({ allowed: false, text: "The goods are picked up: the haulier came" });
    expect(noShowState(undefined, false, null).allowed).toBe(false);
    expect(noShowState(undefined, true, null)).toMatchObject({ allowed: false, text: expect.stringContaining("could not be read") });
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

describe("the switch card before a save that would surprise (Test Council S13-02)", () => {
  const current = { mode: "on", cutoverDay: "2027-01-11" };

  it("holds On with nobody named until “Everyone in the company” is ticked", () => {
    expect(switchSaveWarning({ mode: "off", cutoverDay: "" }, { mode: "on", cutoverDay: "", pilot: [], everyone: false })).toMatchObject({ blocks: true });
    expect(switchSaveWarning({ mode: "off", cutoverDay: "" }, { mode: "on", cutoverDay: "", pilot: [], everyone: true })).toBeNull();
    expect(switchSaveWarning({ mode: "off", cutoverDay: "" }, { mode: "on", cutoverDay: "", pilot: ["u1"], everyone: false })).toBeNull();
  });

  it("warns, without holding, when the cut-over day moves later; says nothing for an earlier day", () => {
    const later = switchSaveWarning(current, { mode: "on", cutoverDay: "2027-01-20", pilot: ["u1"], everyone: false });
    expect(later).toMatchObject({ blocks: false, text: expect.stringContaining("from 11.01.2027 to 20.01.2027") });
    expect(switchSaveWarning(current, { mode: "on", cutoverDay: "2027-01-04", pilot: ["u1"], everyone: false })).toBeNull();
  });

  // Test Council X-Q1 (c): Off saved at once and said nothing of the work in flight (this case pinned "says nothing for Off").
  it("Off with the company set to On says what happens to the open work, and holds until a reason is given", () => {
    const off = { mode: "off", cutoverDay: "", pilot: [], everyone: false };
    expect(switchSaveWarning(current, off)).toMatchObject({ blocks: true, text: expect.stringContaining("Open consignments and trips stay as they are") });
    expect(switchSaveWarning(current, { ...off, note: " no " })).toMatchObject({ blocks: true });
    expect(switchSaveWarning(current, { ...off, note: "Pilot paused over the holidays" })).toMatchObject({ blocks: false, text: expect.stringContaining("haulier links and the portal keep working") });
    // Off saved again over Off: nothing is in flight to speak of.
    expect(switchSaveWarning({ mode: "off", cutoverDay: "2027-01-11" }, off)).toBeNull();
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

describe("“What we owe” on a haulier's page (Test Council S13-03)", () => {
  it("links a haulier invoice into Trucking only for someone who works there; a shipment's cost always", () => {
    expect(owedRowLinked({ source: "haulier-invoice" }, false)).toBe(false);
    expect(owedRowLinked({ source: "haulier-invoice" }, true)).toBe(true);
    expect(owedRowLinked({ source: "cost" }, false)).toBe(true);
  });
});

describe("a call refused because Trucking closed (Test Council S13-08)", () => {
  it("is told apart from every other failure", () => {
    expect(isTruckingClosed({ message: TRUCKING_NOT_OPEN })).toBe(true);
    expect(isTruckingClosed(new Error(TRUCKING_NOT_OPEN))).toBe(true);
    expect(isTruckingClosed(new Error("The trip was changed by someone else. Reload and try again."))).toBe(false);
    expect(isTruckingClosed(null)).toBe(false);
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
