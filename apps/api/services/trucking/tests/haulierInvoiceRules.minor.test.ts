import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { claimsDecidedSince } from "../lib/haulierInvoiceRules";

describe("claimsDecidedSince (TRC-2871)", () => {
  const line = { targetId: "t1", targetRef: "TR-1", claimed: 0, rate: null };

  it("names a line whose accepted claim changed since the save", () => {
    expect(claimsDecidedSince([line], new Map([["t1", { accepted: 6000 }]]))).toMatch(/^TR-1: a claim was decided since the invoice was saved/);
  });

  it("says nothing while the claims are those the invoice was saved with", () => {
    expect(claimsDecidedSince([{ ...line, claimed: 6000 }], new Map([["t1", { accepted: 6000 }]]))).toBeNull();
    expect(claimsDecidedSince([line], new Map())).toBeNull();
  });

  it("turns an EUR claim into the CZK invoice at the line's rate", () => {
    expect(claimsDecidedSince([{ ...line, claimed: 2500, rate: 25 }], new Map([["t1", { accepted: 100 }]]))).toBeNull();
  });
});
