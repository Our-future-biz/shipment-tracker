import { describe, expect, it } from "vitest";
import { haulierApprovedDates } from "./haulierApproved";

const vetted = {
  insurer: "Allianz",
  insurancePolicyNo: "P-1",
  insuranceLimit: 300000,
  insuranceCurrency: "EUR" as const,
  insuranceValidTo: "2027-06-30",
  licenceNo: "KON-1",
  licenceValidTo: null,
  licenceUnlimited: true,
  adrCapable: false,
  preferredLanes: [],
};
const profile = (over: object = {}) => ({
  insuranceLimit: 300000,
  insuranceValidTo: "2027-06-30",
  licenceNo: "KON-1",
  licenceUnlimited: true,
  licenceValidTo: null,
  vetted,
  ...over,
});

describe("haulierApprovedDates (TRC-1490)", () => {
  it("shows the approved insurance date, not a later one only typed", () => {
    expect(haulierApprovedDates(profile({ insuranceValidTo: "2028-06-30" })).insuranceValidTo).toBe("2027-06-30");
  });
  it("takes an earlier typed date at once", () => {
    expect(haulierApprovedDates(profile({ insuranceValidTo: "2027-01-31" })).insuranceValidTo).toBe("2027-01-31");
  });
  it("has no insurance date once the cover is cleared", () => {
    expect(haulierApprovedDates(profile({ insuranceLimit: null })).insuranceValidTo).toBeNull();
  });
  it("has nothing when nothing was approved", () => {
    expect(haulierApprovedDates(profile({ vetted: null }))).toEqual({ insuranceValidTo: null, licence: null });
  });
  it("says unlimited only when both are, and no licence once it is cleared", () => {
    expect(haulierApprovedDates(profile()).licence).toEqual({ validTo: null, unlimited: true });
    expect(haulierApprovedDates(profile({ licenceUnlimited: false, licenceValidTo: "2029-01-01" })).licence).toEqual({ validTo: "2029-01-01", unlimited: false });
    expect(haulierApprovedDates(profile({ licenceNo: "" })).licence).toBeNull();
  });
});
