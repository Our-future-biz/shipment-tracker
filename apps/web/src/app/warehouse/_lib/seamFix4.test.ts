import { describe, expect, it } from "vitest";
import { closeIssuesOf, liveSailingFacts, overFill, planTotals } from "./containerPlan";
import { sealField } from "../_components/container/containerForm";
import { dangerousOffNeedsReason } from "../gate-log/_components/job/DangerousField";
import { keepWords } from "../gate-log/_components/job/HandoverKeep";
import { vgmSentWords } from "@/app/co-loading/_lib/masterJobVgm";

// Test Council, fix step 4, slice S5 - the web's words and small rules: the planned fill against the
// capacity (S5-08), a box's vessel and booking as its Master Job holds them now (S5-10), what holds the
// close (S5-05), the seal on the papers (S5-03), the dangerous-goods mark (S5-04), "VGM sent" (S5-Q4).

describe("a box past its planned fill (S5-08)", () => {
  // A 40' HC: 76.4 cbm inside, planned to 85 % = 64.9 cbm; 26,500 kg.
  const cap = { capacityCbm: 64.9, capacityKg: 26_500 };
  const inside = { insideCbm: 76.4, planningPct: 85 };
  const at = (cbm: number, kg = 10_000) => planTotals(cap, [{ pieces: 1, kg, cbm }]);

  it("says nothing within the plan", () => {
    expect(overFill(at(60), inside, "40' HC")).toBeNull();
  });

  it("is amber past the planned fill, and says what still fits - not 'over the capacity'", () => {
    expect(overFill(at(66), inside, "40' HC")).toEqual({ level: "planned", text: "Over the planned fill (85 % of 76.4 cbm) — 10.4 cbm still fit inside." });
  });

  it("is red past the inside volume, and past the weight", () => {
    expect(overFill(at(80), inside, "40' HC")).toEqual({ level: "over", text: "Over the capacity of a 40' HC — check before stuffing." });
    expect(overFill(at(40, 27_000), inside, "40' HC")).toMatchObject({ level: "over" });
    // No inside volume known for the type: as before.
    expect(overFill(at(66), {}, "")).toEqual({ level: "over", text: "Over the capacity of a container of this type — check before stuffing." });
  });
});

describe("a box made from a Master Job shows the vessel and booking as they are now (S5-10)", () => {
  const box = { vessel: "MSC ANNA", voyage: "123E", bookingNumber: "BKG-77" };
  it("shows its own for a box made by hand, and while the Master Job cannot be read", () => {
    expect(liveSailingFacts(box)).toEqual({ ...box, changed: { vessel: false, booking: false } });
    expect(liveSailingFacts({ ...box, fromMasterJob: { now: null } })).toMatchObject({ voyage: "123E", changed: { vessel: false } });
  });

  it("shows the Master Job's, and marks what the box was made with when it is another", () => {
    expect(liveSailingFacts({ ...box, fromMasterJob: { now: { vessel: "MSC ANNA", voyage: "124E", bookingNumber: "BKG-77" } } })).toEqual({ vessel: "MSC ANNA", voyage: "124E", bookingNumber: "BKG-77", changed: { vessel: true, booking: false } });
    expect(liveSailingFacts({ ...box, fromMasterJob: { now: { vessel: "msc anna ", voyage: "123E", bookingNumber: "BKG-90" } } }).changed).toEqual({ vessel: false, booking: true });
  });
});

describe("what holds the close of an export box (S5-05)", () => {
  it("is the stuffed houses off the box's sailing: a planned one is named on the page and holds nothing", () => {
    const stuffed = "WCZ2: stuffed here, but booked on WEEK 52 — the box sails with WEEK 51";
    const planned = "WCZ3: planned here, but booked on WEEK 52 — the box sails with WEEK 51";
    expect(closeIssuesOf({ gateOutIssues: ["The VGM is not sent", stuffed], sailingIssues: [stuffed, planned] })).toEqual([stuffed]);
    expect(closeIssuesOf({ gateOutIssues: ["The VGM is not sent"] })).toEqual([]);
  });
});

describe("the seal field of a container (S5-03)", () => {
  const box = { direction: "Unloading", gateInAt: null, gateOutAt: null, customs: { t1Mrn: "", sealArrived: "", sealDiffers: false, unload: null } };
  it("is named the seal on the papers on an import box, so nobody corrects it to the seal on the door", () => {
    expect(sealField(box)).toEqual({ label: "Seal on the papers", locked: false });
    expect(sealField({ ...box, direction: "Loading" })).toEqual({ label: "Seal number", locked: false });
  });

  it("asks the reason once the box is gated in or its customs step is recorded, until it has gone out", () => {
    expect(sealField({ ...box, gateInAt: "2026-11-26T08:00:00Z" }).locked).toBe(true);
    expect(sealField({ ...box, customs: { ...box.customs, unload: { at: "x", by: "Eva", how: "officer", label: "", note: "" } } }).locked).toBe(true);
    expect(sealField({ ...box, gateInAt: "2026-11-26T08:00:00Z", gateOutAt: "2026-11-27T08:00:00Z" }).locked).toBe(false);
  });
});

describe("taking the dangerous-goods mark off (S5-04)", () => {
  it("asks a reason only on a record marked dangerous that belongs to a shipment", () => {
    expect(dangerousOffNeedsReason({ dangerousGoods: true, shipmentId: "s1" }, false)).toBe(true);
    expect(dangerousOffNeedsReason({ dangerousGoods: true, shipmentId: null }, false)).toBe(false);
    expect(dangerousOffNeedsReason({ dangerousGoods: null, shipmentId: "s1" }, false)).toBe(false);
    // Setting it is anyone's, at once.
    expect(dangerousOffNeedsReason({ dangerousGoods: false, shipmentId: "s1" }, true)).toBe(false);
  });
});

describe("how long a hand-over's driver details stay (Review 5, M3)", () => {
  const when = () => "28.11.2026 09:00";
  it("says the rule, a manager's keep-for-a-claim with who and why, or that they were removed", () => {
    expect(keepWords({}, when)).toMatch(/removed 12 months after the release - not while the job has an open claim, or a manager keeps them/);
    expect(keepWords({ keptForClaim: { by: "Petr", at: "x", reason: "Consignee disputes who took it" } }, when)).toBe("Kept for a claim: Consignee disputes who took it · Petr · 28.11.2026 09:00");
    expect(keepWords({ erasedAt: "x" }, when)).toMatch(/were removed 12 months after the release/);
  });
});

describe("VGM sent on the sailing's Master Job card (S5-Q4)", () => {
  const when = () => "26.11.2026 14:05";
  it("says the weight, who and when - or that it is not sent yet", () => {
    expect(vgmSentWords({ vgmSent: { kg: 4442, by: "Eva", at: "2026-11-26T13:05:00Z" } }, when)).toBe("VGM sent 4,442 kg by Eva · 26.11.2026 14:05");
    expect(vgmSentWords({ vgmSent: null }, when)).toBe("VGM not sent yet");
  });
});
