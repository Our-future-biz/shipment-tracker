import { describe, expect, it } from "vitest";
import { changedSince, stampOf, type StampParts } from "../lib/invoiceStamp";

const parts: StampParts = {
  customer: { companyName: "A" }, terms: "14 days", duzp: "2026-12-01", dueDate: "2026-12-15", issueDate: "2026-12-01", currency: "EUR", rate: [25, "2026-11-30", 100],
  lines: [["s1", "Freight", 1, 100]], vat: ["Z69"], issuer: { companyName: "Us" }, job: ["Q1", "Hamburg", "Praha"],
};

describe("invoiceStamp", () => {
  it("is the same for the same invoice, and names each part that differs", () => {
    expect(changedSince(stampOf(parts), stampOf({ ...parts }))).toEqual([]);
    expect(changedSince(stampOf(parts), stampOf({ ...parts, duzp: "2026-12-02", customer: { companyName: "B" } }))).toEqual(["the customer", "the DUZP"]);
    expect(changedSince(stampOf(parts), stampOf({ ...parts, vat: ["S21"] }))).toEqual(["the VAT rates"]);
    // The payment terms are named as such, not as another customer.
    expect(changedSince(stampOf(parts), stampOf({ ...parts, terms: "30 days", dueDate: "2026-12-31" }))).toEqual(["the payment terms", "the due date"]);
  });

  it("agrees to nothing it can't read", () => {
    expect(changedSince("rubbish", stampOf(parts)).length).toBe(Object.keys(parts).length);
  });

  it("fits the request (500 characters)", () => {
    expect(stampOf(parts).length).toBeLessThan(500);
  });
});
