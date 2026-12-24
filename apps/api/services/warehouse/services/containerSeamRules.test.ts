import { describe, expect, it } from "vitest";
import { allSeen, closeRefusal, directionChangeRefusal, exportHouseFacts, exportHouseIssues, gateOutMissingFor, gateOutRefusal, papersSealChange, papersSealOf, sailingIssues, sealDiffers, type HouseBooking } from "./containerSeam";

// Test Council S5-03, S5-05, S5-14: the pure rules of the box's seam added in fix step 4.

describe("a change of the seal on the papers of an import box (S5-03)", () => {
  const box = { direction: "Unloading", seal: "MSC123456", gateInAt: new Date(), gateOutAt: null, customsUnloadAt: null };

  // (This test pinned "no trace before the gate-in": changed for Review 5, Minor 2 - free, but the history keeps what it was.)
  it("is free while the box is only expected - logged with what it was - and nothing for an export box", () => {
    expect(papersSealChange({ ...box, gateInAt: null }, "MSC999999", false, undefined)).toEqual({ label: "Seal on the papers: MSC999999", detail: "was MSC123456" });
    expect(papersSealChange({ ...box, direction: "Loading" }, "CZ0084412", false, undefined)).toBeNull();
  });

  it("is nothing when the save sends no seal, or the same one", () => {
    expect(papersSealChange(box, undefined, false, undefined)).toBeNull();
    expect(papersSealChange(box, " MSC123456 ", false, undefined)).toBeNull();
  });

  it("is refused to a plain user once the box is gated in - the retype that passed the check with no note", () => {
    expect(papersSealChange(box, "MSC999999", false, "the door says so")).toEqual({ denied: expect.stringMatching(/only a manager changes it/) });
    // ... and once the customs step is recorded, gated in or not.
    expect(papersSealChange({ ...box, gateInAt: null, customsUnloadAt: new Date() }, "MSC999999", false, undefined)).toEqual({ denied: expect.any(String) });
  });

  it("is a manager's with a reason, and answers the history line that keeps what it was", () => {
    expect(papersSealChange(box, "MSC999999", true, " ok ")).toEqual({ refused: expect.stringMatching(/Say why the seal on the papers is changed/) });
    expect(papersSealChange(box, "MSC999999", true, "B/L corrected by the carrier")).toEqual({ label: "Seal on the papers changed: MSC999999", detail: "was MSC123456 · reason: B/L corrected by the carrier" });
  });

  it("leaves a gated-out box to the evidence rule", () => {
    expect(papersSealChange({ ...box, gateOutAt: new Date() }, "MSC999999", false, undefined)).toBeNull();
  });

  // Review of fix step 4: an emptied, gated-in import box flipped to "Loading" took a new papers seal with no
  // History line, and was flipped back. The direction is fixed once gated in; a box being made an import one is judged.
  it("cannot be got round by turning the box into an export one and back", () => {
    expect(directionChangeRefusal(box, "Loading", 0)).toMatch(/gated in — its direction no longer changes/);
    expect(directionChangeRefusal({ ...box, gateInAt: null, customsUnloadAt: new Date() }, "Loading", 0)).toMatch(/customs step is recorded/);
    expect(directionChangeRefusal({ ...box, gateInAt: null }, "Loading", 2)).toMatch(/while the container has positions/);
    expect(directionChangeRefusal({ ...box, gateInAt: null }, "Loading", 0)).toBeNull();
    expect(directionChangeRefusal(box, "Unloading", 3)).toBeNull();
    expect(directionChangeRefusal(box, undefined, 3)).toBeNull();
    // An export box turned into an import one in the same save: its papers seal change is judged and logged.
    const expected = { ...box, direction: "Loading", gateInAt: null };
    expect(papersSealChange(expected, "MSC999999", false, undefined, "Unloading")).toEqual({ label: "Seal on the papers: MSC999999", detail: "was MSC123456" });
    expect(papersSealChange({ ...box, direction: "Loading" }, "MSC999999", false, undefined, "Unloading")).toEqual({ denied: expect.stringMatching(/only a manager changes it/) });
    expect(papersSealChange(expected, "MSC999999", false, undefined, "Loading")).toBeNull();
  });

  it("judges the door seal by the papers seal as it stood at the customs step: a later edit cannot turn the mark green", () => {
    // Before the step: the box's own seal.
    expect(papersSealOf({ seal: "MSC123456", sealPapersAtUnload: "", customsUnloadAt: null })).toBe("MSC123456");
    // After the step the seal is retyped to the door's: the copy still says they differ.
    const after = { seal: "MSC999999", sealPapersAtUnload: "MSC123456", customsUnloadAt: new Date() };
    expect(sealDiffers(papersSealOf(after), "MSC999999")).toBe(true);
    expect(sealDiffers(after.seal, "MSC999999")).toBe(false);
    // A step recorded before the copy was kept goes by the seal itself.
    expect(papersSealOf({ seal: "MSC123456", sealPapersAtUnload: "", customsUnloadAt: new Date() })).toBe("MSC123456");
  });
});

describe("a house no longer on the box's sailing (S5-05)", () => {
  const W51 = { sailingId: "s51", name: "WEEK 51" };
  const W52 = { sailingId: "s52", name: "WEEK 52" };
  const house = (ref: string, sailing: HouseBooking["sailing"], more: Partial<HouseBooking> = {}): HouseBooking => ({ ref, shipmentId: `ship-${ref}`, stuffed: true, sailing, ...more });

  it("is nothing while every house is on the box's sailing, or none is on any", () => {
    expect(sailingIssues([house("A", W51), house("B", W51)], null)).toEqual([]);
    expect(sailingIssues([house("A", null), house("B", null)], null)).toEqual([]);
    expect(sailingIssues([], null)).toEqual([]);
  });

  it("names a stuffed house rolled to another sailing, and one taken off its sailing", () => {
    expect(sailingIssues([house("A", W51), house("B", W52), house("C", W51)], null)).toEqual([{ issue: "B: stuffed here, but booked on WEEK 52 — the box sails with WEEK 51", stuffed: true }]);
    expect(sailingIssues([house("A", W51), house("B", null), house("C", W51)], null)).toEqual([{ issue: "B: stuffed here, but on no sailing now (rolled or taken off?) — the box sails with WEEK 51", stuffed: true }]);
  });

  it("names a house only planned as planned, and does not hold the box for it", () => {
    expect(sailingIssues([house("A", W51), house("B", W52, { stuffed: false }), house("C", W51)], null)).toEqual([{ issue: "B: planned here, but booked on WEEK 52 — the box sails with WEEK 51", stuffed: false }]);
  });

  it("singles nobody out when no sailing has most of the houses", () => {
    const [issue] = sailingIssues([house("A", W51), house("B", W52)], null);
    expect(issue).toEqual({ issue: "The houses are booked on different sailings: WEEK 51, WEEK 52 — check which of them this box sails with", stuffed: true });
  });

  it("names the one house on no sailing in a box of two (Review 5, Minor 3)", () => {
    expect(sailingIssues([house("A", W51), house("B", null)], null)).toEqual([{ issue: "B: stuffed here, but on no sailing now (rolled or taken off?) — the box sails with WEEK 51", stuffed: true }]);
  });

  it("does not call a box of cargo that mostly never was in Co-Loading a box with strays", () => {
    expect(sailingIssues([house("A", W51), house("B", null), house("C", null)], null)).toEqual([]);
  });

  it("goes by the Master Job's line too: a house taken off the line is named even while it keeps its sailing", () => {
    expect(sailingIssues([house("A", W51), house("B", W51)], ["ship-A"], "MCZCONSOL00000030")).toEqual([{ issue: "B: stuffed here, but not on this container's line of master job MCZCONSOL00000030", stuffed: true }]);
    // Named once: the sailing's words win.
    expect(sailingIssues([house("A", W51), house("C", W51), house("B", W52)], ["ship-A", "ship-C"], "MCZ1")).toHaveLength(1);
  });

  it("never judges a house with no shipment", () => {
    expect(sailingIssues([house("A", W51), { ref: "LOOSE", shipmentId: null, stuffed: true, sailing: null }], ["ship-A"])).toEqual([]);
  });

  it("holds the close for a plain user, and lets a manager close with a reason", () => {
    expect(closeRefusal([], false, undefined)).toBeNull();
    expect(closeRefusal(["B: stuffed here, but booked on WEEK 52"], false, "it sails")).toEqual({ denied: expect.stringMatching(/cannot be closed yet — B: stuffed here.*a manager closes it with a reason/) });
    expect(closeRefusal(["B: stuffed here"], true, "ok")).toEqual({ refused: expect.stringMatching(/Give the reason it is closed anyway/) });
    expect(closeRefusal(["B: stuffed here"], true, "agreed with the desk: it sails in this box")).toBeNull();
  });

  it("a manager's reason covers only what the page showed: an issue found since is named once, then the reason goes through", () => {
    const vgm = "The VGM is not sent";
    const back = "WCZ1: not cleared for export (Under Customs Clearance)";
    const notRead = "WCZ2: its shipment could not be read just now, so its customs status was not checked again";
    const reason = "the carrier has the VGM";
    expect(gateOutRefusal([vgm], true, reason, [vgm])).toBeNull();
    const refusal = gateOutRefusal([vgm, back, notRead], true, reason, [vgm]);
    expect(refusal).toEqual({ refused: expect.stringMatching(/The VGM is not sent; WCZ1: not cleared.*WCZ2: its shipment could not be read.*Give the reason/) });
    // The page never lists a house that was not read: the refusal's own sentence is what was seen, so no second round.
    expect(gateOutRefusal([vgm, back, notRead], true, reason, [(refusal as { refused: string }).refused])).toBeNull();
    // One of them settled meanwhile is no new issue; a page that sends nothing works as before.
    expect(gateOutRefusal([vgm], true, reason, [(refusal as { refused: string }).refused])).toBeNull();
    expect(gateOutRefusal([vgm, back], true, reason)).toBeNull();
    expect(gateOutRefusal([vgm], true, reason, [])).not.toBeNull();
    expect(allSeen([], [])).toBe(true);

    const rolled = "B: stuffed here, but booked on WEEK 52";
    expect(closeRefusal([rolled], true, reason, [])).toEqual({ refused: expect.stringMatching(/B: stuffed here.*Give the reason/) });
    expect(closeRefusal([rolled], true, reason, [rolled])).toBeNull();
  });
});

describe("what a manager let the box leave without, per house (S5-14)", () => {
  const issues = ["The VGM is not sent", "WCZ1: no export MRN", "WCZ1: not cleared for export (Paperwork Verified)", "WCZ12: no export MRN"];
  it("gives a house its own lines and the box's, never another house's", () => {
    expect(gateOutMissingFor("WCZ1", issues)).toEqual(["The VGM is not sent", "no export MRN", "not cleared for export (Paperwork Verified)"]);
    expect(gateOutMissingFor("WCZ12", issues)).toEqual(["The VGM is not sent", "no export MRN"]);
    expect(gateOutMissingFor("WCZ3", ["WCZ1: no export MRN"])).toEqual([]);
  });
});

// Mock test CU30-2257 / 2259 / 2300, 2199, 2920, 2275: what a house may not leave in an export box without.
describe("a house in an export box", () => {
  const MRN = "26CZ51000012345678";
  const CLEARED = "Customs Cleared/Released";
  const house = (over = {}) => ({ handling: "Export", customsMode: "SCP", customsStatus: CLEARED, departureMrn: MRN, departureMrnBy: "Eva Clerk", mrn: "", ...over });

  it("Union goods and a T2L leave only cleared, as at the building's exit, and are asked for no MRN", () => {
    for (const customsMode of ["T2L", "C-Goods"]) {
      expect(exportHouseIssues(house({ customsMode, departureMrn: "", customsStatus: "Under Customs Clearance" }))).toEqual(["not cleared for export (Under Customs Clearance)"]);
      expect(exportHouseIssues(house({ customsMode, departureMrn: "", customsStatus: "" }))).toEqual(["not cleared for export (no customs status)"]);
      expect(exportHouseIssues(house({ customsMode, departureMrn: "" }))).toEqual([]);
    }
  });

  it("a carnet and domestic goods are asked nothing, as before", () => {
    expect(exportHouseIssues(house({ customsMode: "ATA Carnet", departureMrn: "", customsStatus: "" }))).toEqual([]);
    expect(exportHouseIssues(house({ handling: "Domestic", customsMode: "T2L", departureMrn: "", customsStatus: "" }))).toEqual([]);
  });

  it("a T1 is told why the MRN on it does not count", () => {
    const t1 = { customsMode: "T1", customsStatus: "Paperwork Verified" };
    expect(exportHouseIssues(house(t1))).toEqual([]);
    // The same number in both fields: `mrn` of an export house is its export MRN, so nothing is missing.
    expect(exportHouseIssues(house({ ...t1, mrn: MRN }))).toEqual([]);
    expect(exportHouseIssues(house({ ...t1, departureMrnBy: "Shipments" }))).toEqual([expect.stringMatching(/^no transit MRN — the one copied from the shipment/)]);
    expect(exportHouseIssues(house({ ...t1, departureMrn: "" }))).toEqual(["no export MRN"]);
  });

  it("names a cancelled job, unless overridden, and a shipment that did not answer", () => {
    const m = { ...house(), overridden: false, releaseGates: [{ g: "Job not cancelled", s: "Blocked" }] };
    expect(exportHouseIssues(exportHouseFacts("WCZ1", m))).toEqual(["its job is cancelled in Shipments"]);
    expect(exportHouseIssues(exportHouseFacts("WCZ1", { ...m, overridden: true }))).toEqual([]);
    expect(exportHouseIssues(house({ notRead: true }))).toEqual([expect.stringMatching(/could not be read just now/)]);
  });
});
