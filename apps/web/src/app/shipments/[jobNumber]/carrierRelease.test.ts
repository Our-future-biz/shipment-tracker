import { describe, expect, it } from "vitest";
import { carrierReleaseHint, carrierReleaseText, withReleasesApart } from "./carrierRelease";

const FIELDS = [
  { key: "masterBolType", label: "Master BoL Type" },
  { key: "originalsReceivedDate", label: "Originals Received" },
  { key: "telexReleaseReceivedDate", label: "Telex Release Received" },
  { key: "deliveryOrderDate", label: "Delivery Order" },
];
const NONE = { originalsReceivedDate: null, telexReleaseReceivedDate: null, deliveryOrderDate: null };

describe("the two releases of a shipment on a master job", () => {
  it("are named apart, the carrier's read only above the shipment's own", () => {
    const rows = withReleasesApart(FIELDS, { masterJobId: "mj" });
    expect(rows.map((f) => f.label)).toEqual(["Master BoL Type", "Carrier's Release", "House Originals Received", "House Telex Release", "House Delivery Order"]);
    expect(rows[1]).toMatchObject({ ro: true });
  });

  it("stay one on a shipment of no master job", () => {
    expect(withReleasesApart(FIELDS, { masterJobId: null })).toEqual(FIELDS);
  });

  it("say what the carrier released and when, or that nothing is recorded", () => {
    expect(carrierReleaseText({ ...NONE, deliveryOrderDate: "2026-12-12", telexReleaseReceivedDate: "2026-12-10" })).toBe("Delivery order 12.12.2026 · Telex release 10.12.2026");
    expect(carrierReleaseText(NONE)).toBe("None recorded on the master job");
    expect(carrierReleaseText(null)).toBe("");
  });

  it("say whether the carrier's release lets the cargo go at the warehouse: on a Direct MBL alone", () => {
    expect(carrierReleaseHint("Direct MBL")).toContain("it releases this shipment at the warehouse too");
    for (const type of ["OBL", "SWB", "", null]) expect(carrierReleaseHint(type)).toContain("It does not release this shipment");
  });
});
