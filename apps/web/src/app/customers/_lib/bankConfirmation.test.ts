import { describe, expect, it } from "vitest";
import { accountAdded, confirmationNote, confirmationProblem } from "./bankConfirmation";

describe("a new bank account's confirmation (Owl Council 3, F2·H1·C6)", () => {
  it("is asked only when the draft lists an account the saved terms do not", () => {
    expect(accountAdded(["19-2000145399/0800"], ["19-2000145399/0800"])).toBe(false);
    expect(accountAdded(["19-2000145399/0800", "DE89370400440532013000"], ["19-2000145399/0800"])).toBe(false);
    expect(accountAdded([], ["19-2000145399/0800"])).toBe(true);
    expect(accountAdded(["19-2000145399/0800"], ["19-2000145399/0800", "DE89370400440532013000"])).toBe(true);
  });

  it("needs how and who, both, before Save", () => {
    expect(confirmationProblem(false, "", "")).toBeNull();
    expect(confirmationProblem(true, "  ", "Eva")).toMatch(/how the new bank account was confirmed/);
    expect(confirmationProblem(true, "Called back the known number", undefined)).toMatch(/who confirmed/);
    expect(confirmationProblem(true, "Called back the known number", "Eva")).toBeNull();
  });

  it("is said in words, or that it is not recorded", () => {
    expect(confirmationNote(" Called back +420 601 222 333 ", " Eva ")).toBe("Confirmed by Eva: Called back +420 601 222 333");
    expect(confirmationNote("Called back", "")).toBe("Confirmed by someone not named: Called back");
    expect(confirmationNote("", "")).toBe("How it was confirmed is not recorded.");
  });
});
