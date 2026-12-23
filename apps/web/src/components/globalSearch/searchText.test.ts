import { describe, expect, it } from "vitest";
import { cutSearchText, SEARCH_MAX_BYTES } from "./searchText";

describe("cutSearchText", () => {
  it("leaves a text the server takes as it is", () => {
    expect(cutSearchText("CZ00000053")).toBe("CZ00000053");
    expect(cutSearchText("a".repeat(SEARCH_MAX_BYTES))).toHaveLength(SEARCH_MAX_BYTES);
  });

  it("counts bytes, not letters, and never splits a letter", () => {
    expect(cutSearchText("a".repeat(201))).toHaveLength(200);
    expect(cutSearchText("ř".repeat(101))).toBe("ř".repeat(100));
    expect(cutSearchText(`${"a".repeat(198)}😀`)).toBe("a".repeat(198));
  });
});
