import { describe, expect, it } from "vitest";
import { customsUnloadProblem, customsUnloadRequest, houseBoxSealShown, isCustomsUnloadHow, kgWords, papersSealNow, sealDiffers, sealNoticeWords, sealShown, type CustomsUnloadDraft } from "./containerSeam";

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
