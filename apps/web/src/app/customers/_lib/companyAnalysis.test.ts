import { describe, expect, it } from "vitest";
import { legalFormText } from "./companyAnalysis";

describe("legalFormText", () => {
  it("names a spolek and the other common forms ARES sends (CDB#17)", () => {
    expect(legalFormText("706")).toBe("Spolek");
    expect(legalFormText("205")).toBe("Družstvo");
    expect(legalFormText("112")).toBe("Společnost s r.o. (s.r.o.)");
  });

  it("keeps a code it does not know, and a dash for none", () => {
    expect(legalFormText("999")).toBe("999");
    expect(legalFormText("")).toBe("—");
  });
});
