import { describe, expect, it } from "vitest";
import { customsUnloadProblem, kgWords, papersSealNow, sealDiffers, type CustomsUnloadDraft } from "./containerSeam";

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
