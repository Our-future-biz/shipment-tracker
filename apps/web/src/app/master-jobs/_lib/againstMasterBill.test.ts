import { describe, expect, it } from "vitest";
import { billDifference } from "./againstMasterBill";

const sum = (total: number, have = 3, of = 3) => ({ total, have, of, unread: false });

describe("the shipments against the Master B/L (Council Outlay 17, H1)", () => {
  it("says how much more or less the shipments have", () => {
    expect(billDifference(sum(1200), "1 197,5", "MBL")).toEqual({ text: "+2.5", differs: true, why: "The shipments have 2.5 more than the MBL" });
    expect(billDifference(sum(1200), "2,400", "MAWB")).toEqual({ text: "-1,200", differs: true, why: "The shipments have 1,200 less than the MAWB" });
  });
  it("is none when they are the same to two decimals", () => {
    expect(billDifference(sum(28.123), "28.12", "MBL")).toMatchObject({ text: "0", differs: false });
  });
  it("is not given while a figure is missing on either side", () => {
    expect(billDifference(sum(5), " ", "MBL")).toEqual({ text: "", differs: false, why: "Not filled in on MBL Details" });
    expect(billDifference(sum(5), "2 or 3", "MBL").why).toContain("is not one number");
    expect(billDifference(sum(5, 2, 3), "9", "MBL")).toEqual({ text: "", differs: false, why: "Only 2 of the 3 shipments have it" });
    expect(billDifference(sum(0, 0, 3), "9", "MBL").why).toBe("No shipment has it yet");
  });
});
