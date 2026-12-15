import { describe, expect, it } from "vitest";
import { haulierBlockHint } from "./payables";

// TRC-2722: while Trucking is switched Off (or before its day), only a superadmin can record a haulier invoice's payment.
describe("haulier invoices hint while Trucking is closed to the company", () => {
  it("says a superadmin records the payment while Trucking is not open", () => {
    expect(haulierBlockHint("included", true)).toMatch(/a superadmin approves them and records their payment/);
  });

  it("says nothing of it while Trucking is open, or when the invoices are not listed", () => {
    expect(haulierBlockHint("included")).not.toMatch(/superadmin/);
    expect(haulierBlockHint("hidden", true)).not.toMatch(/superadmin/);
  });
});
