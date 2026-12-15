import { describe, expect, it } from "vitest";
import { approveHint } from "./haulierInvoices";

describe("approveHint of a credit note (TRC-2223)", () => {
  it("says the credited amounts come off the real cost, not that the invoiced amounts go on it", () => {
    const hint = approveHint({ kind: "CREDIT_NOTE", difference: 0, currency: "CZK", holdReasons: [], totalNet: 1000, lines: [] });
    expect(hint).toMatch(/^Approving takes the credited amounts off the jobs' real cost/);
    expect(hint).not.toMatch(/invoiced amounts on the jobs/);
  });
});
