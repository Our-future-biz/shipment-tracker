import { describe, expect, it } from "vitest";
import { customsUnloadProblem, kgWords, sealDiffers, type CustomsUnloadDraft } from "./containerSeam";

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
    expect(customsUnloadProblem(draft({ sealArrived: "MSC999999" }), "MSC123456")).toMatch(/not the one on the papers \(MSC123456\)/);
    expect(customsUnloadProblem(draft({ sealArrived: "MSC999999", note: "Officer checked, new seal" }), "MSC123456")).toBeNull();
  });

  it("writes weights as the warehouse reads them", () => {
    expect(kgWords(4442)).toBe("4,442 kg");
    expect(kgWords(null)).toBe("—");
  });
});
