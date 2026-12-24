import { describe, expect, it } from "vitest";
import { notSearchedText, cutSearchText, SEARCH_MAX_BYTES } from "./searchText";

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

describe("notSearchedText", () => {
  it("names the kinds that could not be asked, and nothing when all answered", () => {
    const group = (label: string, isError: boolean) => ({ label, isError });
    expect(notSearchedText([group("Shipments", false), group("Invoices & Credit Notes", true)])).toBe("Not searched: Invoices & Credit Notes — the search there failed, try again.");
    expect(notSearchedText([group("Shipments", false)])).toBe("");
    // A kind that answered but for a part of it names the part.
    expect(notSearchedText([{ ...group("Shipments", false), notRead: "Customs invoice numbers" }])).toBe("Not searched: Customs invoice numbers — the search there failed, try again.");
  });
});
