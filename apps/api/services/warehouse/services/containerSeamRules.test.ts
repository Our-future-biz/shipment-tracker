import { describe, expect, it } from "vitest";
import { allSeen, closedNumberChange, closedSealChange, closeRefusal, customsUnloadRefusal, directionChangeRefusal, exportHouseFacts, exportHouseIssues, gateOutMissingFor, gateOutRefusal, importLineIssues, missingFromLine, notStuffedIssue, papersSealChange, papersSealOf, sailingIssues, sealDiffers, sealUnderOtherNumber, staleSealRefusal, staleVgmRefusal, type HouseBooking } from "./containerSeam";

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

// Mock test system-30, MJ30-2625: anyone changed the seal of a closed box, with no reason and no History line.
describe("a change of the seal of a closed export box, before it leaves", () => {
  const box = { direction: "Loading", seal: "CZ0084412", closedAt: new Date(), gateOutAt: null };

  it("is a manager's with a reason, and answers the history line that keeps what it was", () => {
    expect(closedSealChange(box, "CZ0099999", false, "typed wrong at the close")).toEqual({ denied: expect.stringMatching(/only a manager changes the seal/) });
    expect(closedSealChange(box, "CZ0099999", true, " ok ")).toEqual({ refused: expect.stringMatching(/Say why the seal is changed/) });
    expect(closedSealChange(box, " CZ0099999 ", true, "typed wrong at the close")).toEqual({ label: "Seal changed after the close: CZ0099999", detail: "was CZ0084412 · reason: typed wrong at the close" });
  });

  it("is refused over a seal a colleague changed since the form was opened, showing the current one", () => {
    const at = { ...box, seal: "NOVA-3", customsUnloadAt: null, strippingStartedAt: null };
    expect(staleSealRefusal(at, "MOJE-4", "ZAV-2")).toMatch(/closed or its seal changed meanwhile: its seal is now NOVA-3.*Only a manager/);
    expect(staleSealRefusal({ ...at, closedAt: null }, "MOJE-4", "ZAV-2")).toMatch(/^The seal was changed meanwhile: it is now NOVA-3/);
    // The papers seal of an import box is not named before its customs step.
    const papers = { ...at, direction: "Unloading", closedAt: null };
    expect(staleSealRefusal(papers, "MOJE-4", "ZAV-2")).not.toMatch(/NOVA-3/);
    expect(staleSealRefusal({ ...papers, customsUnloadAt: new Date() }, "MOJE-4", "ZAV-2")).toMatch(/NOVA-3/);
    // Not touched, the same one typed, opened with the current one, or an older browser tab.
    expect([staleSealRefusal(at, undefined, "ZAV-2"), staleSealRefusal(at, "NOVA-3 ", "ZAV-2"), staleSealRefusal(at, "MOJE-4", "NOVA-3"), staleSealRefusal(at, "MOJE-4", undefined)]).toEqual([null, null, null, null]);
  });

  it("never leaves the closed box without a seal", () => {
    expect(closedSealChange(box, "  ", true, "typed wrong at the close")).toEqual({ refused: expect.stringMatching(/A closed container has a seal/) });
  });

  it("is nothing for the same seal, before the close, after the gate-out and for an import box", () => {
    expect(closedSealChange(box, undefined, false, undefined)).toBeNull();
    expect(closedSealChange(box, "CZ0084412 ", false, undefined)).toBeNull();
    expect(closedSealChange({ ...box, closedAt: null }, "X1", false, undefined)).toBeNull();
    expect(closedSealChange({ ...box, gateOutAt: new Date() }, "X1", false, undefined)).toBeNull();
    expect(closedSealChange({ ...box, direction: "Unloading" }, "X1", false, undefined)).toBeNull();
  });
});

// MJ30-2633: the seal of the close was written onto a shipment on the line that was never in the box.
// Test run MJ31, fault 8: the number of a closed box was free to anyone, and the void of its close then called the seal gone.
describe("a change of the number of a closed export box, before it leaves", () => {
  const box = { direction: "Loading", number: "MSKU1234565", seal: "ZAV-1", closedAt: new Date(), gateOutAt: null };

  it("is a manager's with a reason, and answers the history line that keeps what it was", () => {
    expect(closedNumberChange(box, "TEMU7150522", false, "typed wrong")).toEqual({ denied: "The container is closed under its seal: only a manager changes its number (with a reason)." });
    expect(closedNumberChange(box, "TEMU7150522", true, " no ")).toEqual({ refused: expect.stringMatching(/^Say why the container number is changed \(at least 5 characters\)/) });
    expect(closedNumberChange(box, "TEMU7150522", true, "typed wrong")).toEqual({ label: "Container number changed after the close: TEMU7150522", detail: "was MSKU1234565 · reason: typed wrong" });
  });

  it("is nothing for the same number written otherwise, before the close, after the gate-out and for an import box", () => {
    expect(closedNumberChange(box, "msku 123456-5", false, undefined)).toBeNull();
    expect(closedNumberChange(box, undefined, false, undefined)).toBeNull();
    expect(closedNumberChange({ ...box, closedAt: null }, "TEMU7150522", false, undefined)).toBeNull();
    expect(closedNumberChange({ ...box, gateOutAt: new Date() }, "TEMU7150522", false, undefined)).toBeNull();
    expect(closedNumberChange({ ...box, direction: "Unloading" }, "TEMU7150522", false, undefined)).toBeNull();
  });

  it("the seal is found under the other number the master job still has it on", () => {
    const lines = [{ containerNumber: "MSKU1234565", sealNumber: "ZAV-1" }, { containerNumber: "TEMU7150522", sealNumber: "" }];
    expect(sealUnderOtherNumber(lines, "TEMU7150522", "ZAV-1")).toBe("MSKU1234565");
    expect(sealUnderOtherNumber(lines, "MSKU1234565", "ZAV-1")).toBeNull();
    expect(sealUnderOtherNumber(lines, "TEMU7150522", "ZAV-9")).toBeNull();
  });
});

// Fault 70: the refusal said the seal on the papers, which is hidden so that nobody copies it.
it("the customs step refused over another seal does not say the one on the papers", () => {
  const refusal = customsUnloadRefusal({ direction: "Unloading", seal: "NOVA-8", strippingStartedAt: null }, { how: "officer", sealArrived: "STARA-7" });
  expect(refusal).toEqual({ refused: "The seal on the door (STARA-7) is not the one on the papers — say what customs said about it" });
});

// Fault 76: a VGM from a page read before a colleague sent theirs wrote over it.
describe("a VGM sent from an out-of-date page", () => {
  const sent = { vgmSentAt: new Date("2026-12-30T09:00:00.000Z"), vgmSentBy: "Jana", vgmSentKg: 4800, tareKg: 3800, dunnageKg: null };
  it("is refused with what the colleague sent", () => {
    expect(staleVgmRefusal(sent, "")).toBe("The VGM was sent meanwhile by Jana: 4,800 kg, with tare 3,800 kg and dunnage 0 kg. Yours was not sent — check it against theirs, then send it again if it is right");
    expect(staleVgmRefusal(sent, "2026-12-30T08:00:00.000Z")).not.toBeNull();
  });
  it("goes on over the one the page showed, over none, and from an older page that says nothing", () => {
    expect(staleVgmRefusal(sent, "2026-12-30T09:00:00.000Z")).toBeNull();
    expect(staleVgmRefusal({ ...sent, vgmSentAt: null }, "2026-12-30T08:00:00.000Z")).toBeNull();
    expect(staleVgmRefusal(sent, undefined)).toBeNull();
  });
});

describe("a shipment on the master job's line that is not stuffed", () => {
  const known = new Map([
    ["s2", { name: "WCZ2", cancelled: false }],
    ["s3", { name: "WCZ3", cancelled: true }],
  ]);

  it("holds the close, named - and one with no position in the warehouse is counted", () => {
    expect(notStuffedIssue(["s1", "s2"], [], new Set(["s1"]), known, "MCZ1")).toBe("The line of master job MCZ1 also has WCZ2, not stuffed here — stuff it, or take it off that line first");
    expect(notStuffedIssue(["s1", "s2", "s9"], [], new Set(["s1"]), known, "MCZ1")).toMatch(/also has WCZ2, 1 shipment with no position in the warehouse, not stuffed/);
  });

  it("is nothing when all are stuffed, for a cancelled one, and for one split over another box of the master job", () => {
    expect(notStuffedIssue(["s1"], [], new Set(["s1"]), known, "MCZ1")).toBeNull();
    expect(notStuffedIssue(["s1", "s3"], [], new Set(["s1"]), known, "MCZ1")).toBeNull();
    expect(notStuffedIssue(["s1", "s2"], ["s2"], new Set(["s1"]), known, "MCZ1")).toBeNull();
  });
});

// MJ30-2578: an import box said nothing of a house taken off its master job.
// Test run MJ31, fault 9: an import box without one of its line's shipments read "Every house is accounted for".
it("a shipment on an import box's line that is not among its houses is named, but for a cancelled one and one on another line", () => {
  const known = new Map([
    ["s2", { name: "WCZ2", cancelled: false }],
    ["s3", { name: "WCZ3", cancelled: true }],
  ]);
  expect(missingFromLine(["s1", "s2", "s3", "s4", "s9"], ["s4"], new Set(["s1"]), known)).toEqual(["WCZ2", "1 shipment with no position in the warehouse"]);
  expect(missingFromLine(["s1", "s2"], [], new Set(["s1", "s2"]), known)).toEqual([]);
});

describe("an import house no longer on the master job's line", () => {
  it("is named, and nothing is said without a line to judge by or for a house with no shipment", () => {
    const houses = [{ ref: "WCZ1", shipmentId: "s1" }, { ref: "WCZ2", shipmentId: "s2" }, { ref: "WCZ3", shipmentId: null }];
    expect(importLineIssues(houses, ["s1"], "MCZ1")).toEqual(["WCZ2: in this container, but not on its line of master job MCZ1"]);
    expect(importLineIssues(houses, null, "MCZ1")).toEqual([]);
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
