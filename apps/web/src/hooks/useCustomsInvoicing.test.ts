import { describe, expect, it } from "vitest";
import { unsavedField } from "./useCustomsInvoicing";

describe("unsavedField", () => {
  it("names the field and what was typed, which may be nowhere else once the tab is closed", () => {
    expect(unsavedField("Value", " 1 250,50 ")).toBe('Could not save Value ("1 250,50")');
    expect(unsavedField("Issued Invoice Number", "")).toBe("Could not save Issued Invoice Number (emptied)");
  });
});
