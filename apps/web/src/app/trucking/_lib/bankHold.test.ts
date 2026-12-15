import { describe, expect, it } from "vitest";
import { bankHoldWarnings } from "./bankHold";

const NOW = Date.parse("2026-12-15T10:00:00Z");
const change = {
  bankAccountsChangedAt: "2026-12-10T09:00:00Z",
  bankAccountsChangedBy: "Petr Novák",
  bankAccountsChangedByUserId: "u-petr",
  bankChangeHoldUntil: "2027-01-09T09:00:00Z",
};

describe("bankHoldWarnings (TRC-2795)", () => {
  it("warns of a bank-account change within the 30 days, naming who made it", () => {
    expect(bankHoldWarnings(change, "u-jana", NOW)).toEqual([expect.stringMatching(/^The haulier's bank accounts were changed by Petr Novák on .*less than 30 days ago: a manager must approve the payment$/)]);
  });
  it("says nothing once the 30 days are over, or with no change", () => {
    expect(bankHoldWarnings({ ...change, bankChangeHoldUntil: "2026-12-01T00:00:00Z" }, "u-jana", NOW)).toEqual([]);
    expect(bankHoldWarnings({ ...change, bankAccountsChangedAt: null, bankChangeHoldUntil: null }, "u-petr", NOW)).toEqual([]);
    expect(bankHoldWarnings(null, "u-jana", NOW)).toEqual([]);
  });
  it("warns the user who made the change, also after the 30 days", () => {
    expect(bankHoldWarnings({ ...change, bankChangeHoldUntil: "2026-12-01T00:00:00Z" }, "u-petr", NOW)).toEqual([expect.stringMatching(/^You last changed/)]);
  });
});
