import { describe, expect, it } from "vitest";
import { asksForReason, customsUnloadProblem, customsUnloadRequest, directionKnown, eventShown, houseBoxSealShown, isCustomsUnloadHow, issueSentence, issuesShown, kgWords, masterSealState, papersSealNow, sealDiffers, sealNoticeWords, sealShown, waitsForCustoms, type CustomsUnloadDraft } from "./containerSeam";

// Owl Council 2, C7: the customs step before an import box is stripped, as the dialog asks it.

const draft = (over: Partial<CustomsUnloadDraft> = {}): CustomsUnloadDraft => ({ how: "officer", t1Mrn: "", sealArrived: "MSC123456", note: "", ...over });

describe("the customs step before stripping", () => {
  it("asks how, and the seal on the door", () => {
    expect(customsUnloadProblem(draft(), "MSC123456")).toBeNull();
    expect(customsUnloadProblem(draft({ how: "" }), "")).toMatch(/Say how/);
    expect(customsUnloadProblem(draft({ sealArrived: " " }), "")).toMatch(/seal as it arrived/);
  });

  it("takes a T1 MRN only in its format", () => {
    expect(customsUnloadProblem(draft({ t1Mrn: "26CZ51000012345678" }), "MSC123456")).toBeNull();
    expect(customsUnloadProblem(draft({ t1Mrn: "T1-4711" }), "MSC123456")).toBeTruthy();
  });

  it("asks what customs said when the seal on the door is another than on the papers", () => {
    expect(sealDiffers("MSC123456", "msc 123-456")).toBe(false);
    expect(sealDiffers("MSC123456", "none")).toBe(true);
    expect(sealDiffers("", "none")).toBe(false);
    // (This test pinned the papers seal named in the message: changed for Test Council S5-03 - the door seal is asked blind.)
    const problem = customsUnloadProblem(draft({ sealArrived: "MSC999999" }), "MSC123456");
    expect(problem).toMatch(/not the one on the papers — say what customs said/);
    expect(problem).not.toContain("MSC123456");
    expect(customsUnloadProblem(draft({ sealArrived: "MSC999999", note: "Officer checked, new seal" }), "MSC123456")).toBeNull();
  });

  it("compares against the master job's line as it is now, for a box made from one (Test Council S5-03)", () => {
    expect(papersSealNow({ seal: "MSC123456" })).toBe("MSC123456");
    expect(papersSealNow({ seal: "MSC123456", fromMasterJob: { line: { sealNumber: " MSC777777 " } } })).toBe("MSC777777");
    // The line names no seal, or the master job could not be read: the box's own.
    expect(papersSealNow({ seal: "MSC123456", fromMasterJob: { line: { sealNumber: "" } } })).toBe("MSC123456");
    expect(papersSealNow({ seal: "MSC123456", fromMasterJob: { line: null } })).toBe("MSC123456");
  });

  it("writes weights as the warehouse reads them", () => {
    expect(kgWords(4442)).toBe("4,442 kg");
    expect(kgWords(null)).toBe("—");
  });
});

// Review of system-26: the blind door-seal check (S5-03) was got round - floor mode printed "(papers: X)" above the
// dialog that hides it and "seal X" in its header, and the container page "Seal on the papers X" above "Record the
// customs step…".
describe("which seal a screen names", () => {
  const unload = { at: "2026-11-20T07:00:00.000Z", by: "Jana", how: "officer", label: "A customs officer let us unload", note: "" };
  const box = (over: Partial<Parameters<typeof sealShown>[0]> = {}) => ({ direction: "Unloading", seal: "MSK123", strippingStartedAt: null, customs: { unload: null }, fromMasterJob: null, ...over });

  it("an import box names no papers seal before its customs step", () => {
    expect(sealShown(box())).toBeNull();
    expect(sealShown(box({ fromMasterJob: { line: { sealNumber: "MJ999" } } }))).toBeNull();
  });

  it("once the step is recorded, the papers seal as it is now - the master job's line first", () => {
    expect(sealShown(box({ customs: { unload } }))).toBe("MSK123");
    expect(sealShown(box({ customs: { unload }, fromMasterJob: { line: { sealNumber: "MJ999" } } }))).toBe("MJ999");
    // An older box stripped before the step was asked.
    expect(sealShown(box({ strippingStartedAt: "2026-11-20T08:00:00.000Z" }))).toBe("MSK123");
    // The stripping started: a manager corrects the container's own, and that is the one shown.
    expect(sealShown(box({ customs: { unload }, strippingStartedAt: "2026-11-20T08:00:00.000Z", fromMasterJob: { line: { sealNumber: "MJ999" } } }))).toBe("MSK123");
  });

  it("an export box's seal is the one of its close, always shown", () => {
    expect(sealShown(box({ direction: "Loading", seal: "CLOSE1" }))).toBe("CLOSE1");
    expect(sealShown(box({ direction: "Loading", seal: "" }))).toBe("");
  });

  it("a gate record's box: an import seal once the house is tallied or the box has gone out", () => {
    const house = { direction: "Unloading", seal: "MSK123", tallyOutcome: "", gateOutAt: null };
    expect(houseBoxSealShown(house)).toBeNull();
    expect(houseBoxSealShown({ ...house, tallyOutcome: "received" })).toBe("MSK123");
    expect(houseBoxSealShown({ ...house, gateOutAt: "2026-11-21T08:00:00.000Z" })).toBe("MSK123");
    expect(houseBoxSealShown({ ...house, direction: "Loading" })).toBe("MSK123");
  });
});

// Mock test system-30, faults 169 and 178: "seal sent back" stood beside a line that had no seal, or another one.
describe("the box's seal against its master job's line", () => {
  const box = (over: Partial<Parameters<typeof masterSealState>[0]> = {}) => ({ direction: "Loading", seal: "S1", closedAt: "2026-12-24T08:00:00Z", masterSealSent: "S1", strippingStartedAt: null, customs: { unload: null }, fromMasterJob: { line: { sealNumber: "S1" }, now: {} }, ...over });

  it("is said sent only while the line holds it, and offered again when it does not", () => {
    expect(masterSealState(box())).toEqual({ sent: true, line: null, offer: false });
    expect(masterSealState(box({ fromMasterJob: { line: { sealNumber: "" }, now: {} } }))).toEqual({ sent: false, line: "", offer: true });
    expect(masterSealState(box({ fromMasterJob: { line: { sealNumber: "S2" }, now: {} } }))).toEqual({ sent: false, line: "S2", offer: true });
    expect(masterSealState(box({ masterSealSent: "" }))).toEqual({ sent: false, line: null, offer: true });
  });

  it("goes by what was sent while the master job cannot be read, and is on no line once the container is off it", () => {
    expect(masterSealState(box({ fromMasterJob: { line: null, now: null } }))).toEqual({ sent: true, line: null, offer: false });
    expect(masterSealState(box({ fromMasterJob: { line: null, now: {} } }))).toEqual({ sent: false, line: null, offer: false });
  });

  it("says nothing of an export box not closed yet, or a box made by hand", () => {
    const nothing = { sent: false, line: null, offer: false };
    expect(masterSealState(box({ closedAt: null, seal: "", masterSealSent: "" }))).toEqual(nothing);
    expect(masterSealState(box({ fromMasterJob: null }))).toEqual(nothing);
  });

  it("names the line's seal on an import box made without one, once the papers seal may be shown", () => {
    const imp = box({ direction: "Unloading", seal: "", closedAt: null, masterSealSent: "", fromMasterJob: { line: { sealNumber: "MJ9" }, now: {} } });
    expect(masterSealState(imp).line).toBeNull();
    expect(masterSealState({ ...imp, customs: { unload: { at: "x" } } })).toEqual({ sent: false, line: "MJ9", offer: false });
  });
});

describe("the history while the papers seal must not be seen (MJ30-2571)", () => {
  it("leaves the seal out, and keeps who, when and why", () => {
    const changed = { kind: "papersSealChanged", label: "Seal on the papers changed: SECRET2", detail: "was SECRET1 · reason: B/L corrected", by: "Eva" };
    const hidden = eventShown(changed, true);
    expect(JSON.stringify(hidden)).not.toMatch(/SECRET/);
    expect(hidden).toMatchObject({ by: "Eva", detail: expect.stringMatching(/reason: B\/L corrected$/) });
    expect(eventShown(changed, false)).toBe(changed);
    expect(eventShown({ kind: "customsUnload", label: "Cleared at the port — seal as arrived X (papers: SECRET1, differs) · T1 26CZ" }, true).label).toBe("Cleared at the port — seal as arrived X · T1 26CZ");
    expect(eventShown({ kind: "gateIn", label: "Container gate-in" }, true).label).toBe("Container gate-in");
  });
});

describe("what the gate-out and the from-a-master-job dialogs go by", () => {
  it("knows an issue customs may have settled since (MJ30-3118)", () => {
    expect(waitsForCustoms(["The VGM is not sent"])).toBe(false);
    expect(waitsForCustoms(["The VGM is not sent", "WCZ1: no export MRN"])).toBe(true);
    expect(waitsForCustoms(["WCZ1: not cleared for export (Waiting For Commercial Paperwork)"])).toBe(true);
  });

  it("asks the direction of a master job that is neither Import nor Export", () => {
    expect(["Import", "Export", "Domestic", ""].map(directionKnown)).toEqual([true, true, false, false]);
  });
});

describe("the customs step as it is sent", () => {
  it("takes the server's three ways only, trims what was typed and leaves out what was not", () => {
    expect(customsUnloadRequest({ how: "", t1Mrn: "", sealArrived: "MSK1", note: "" })).toBeNull();
    expect(customsUnloadRequest({ how: "officer", t1Mrn: "  ", sealArrived: " MSK1 ", note: "" })).toEqual({ how: "officer", sealArrived: "MSK1" });
    expect(customsUnloadRequest({ how: "authorised", t1Mrn: " 26CZ1234567890ABC1 ", sealArrived: "none", note: " seal cut by customs " })).toEqual({
      how: "authorised",
      sealArrived: "none",
      t1Mrn: "26CZ1234567890ABC1",
      note: "seal cut by customs",
    });
    expect(isCustomsUnloadHow("cleared")).toBe(true);
    expect(isCustomsUnloadHow("waved through")).toBe(false);
  });
});

describe("a seal that did not reach the master job", () => {
  const notice = "The seal was not sent to the master job: the master job could not be reached — send it again from the container page.";
  it("shows the server's own sentence, and a warehouse hand is told to pass it on", () => {
    expect(sealNoticeWords(notice, false)).toBe(notice);
    expect(sealNoticeWords(` ${notice} `, true)).toBe(`${notice} Tell the office.`);
  });
});

describe("the gate-out the server refused", () => {
  it("asks a manager for the reason where the server does, not for a refusal nobody passes", () => {
    expect(asksForReason("The container cannot leave yet — WCZ1: its shipment could not be read just now. Give the reason it leaves anyway (at least 5 characters).")).toBe(true);
    expect(asksForReason("The container cannot leave yet — The VGM is not sent. A manager can let it go with a reason.")).toBe(false);
    expect(asksForReason("WCZ1 is on hold")).toBe(false);
    expect(issueSentence("not cleared for export (Paperwork Verified)")).toBe("Not cleared for export (Paperwork Verified)");
  });

  it("sends with the reason what the dialog showed: the page's list, or the last refusal in place of it", () => {
    expect(issuesShown(["The VGM is not sent"], "")).toEqual(["The VGM is not sent"]);
    // A lost connection says nothing of the issues: the page's own list was the one shown.
    expect(issuesShown(["The VGM is not sent"], "Failed to fetch")).toEqual(["The VGM is not sent"]);
    expect(issuesShown(["The VGM is not sent"], "The container cannot leave yet — WCZ1: no export MRN. Give the reason …")).toEqual(["The container cannot leave yet — WCZ1: no export MRN. Give the reason …"]);
  });
});
