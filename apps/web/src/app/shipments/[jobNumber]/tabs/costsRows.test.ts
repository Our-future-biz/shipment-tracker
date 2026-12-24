import { describe, expect, it } from "vitest";
import { basisWords, locksAt, noRateDate, sellRowsOf } from "./costsRows";

describe("the day the job's ČNB rates go by, in words (faults 60, 252)", () => {
  it("names the delivery of a Domestic or Road Department job, the arrival or departure of the others", () => {
    expect([basisWords("ata"), basisWords("delivery"), basisWords("plannedDelivery")]).toEqual(["ATA", "delivery", "planned delivery"]);
    expect(locksAt({ basis: "plannedDelivery", direction: "import", status: "provisional" }, true)).toBe("the delivery");
    expect(locksAt({ basis: "etd", direction: "export", status: "provisional" }, false)).toBe("ATD");
    expect(noRateDate({ basis: "today", direction: "import", status: "provisional" }, true)).toBe("No delivery date — using today's rate");
    expect(noRateDate({ basis: "today", direction: "import", status: "provisional" }, false)).toBe("No ETA / ATA date — using today's rate");
  });
});

describe("a selling row's VAT code (faults 46, 96)", () => {
  it("is kept on the row, so a copy takes it along", () => {
    const line = { id: "a", createdAt: "2026-12-23T10:00:00.000Z" };
    expect(sellRowsOf([{ ...line, vatCode: "S21" }, { ...line, vatCode: null }] as never).map((r) => r.vatCode)).toEqual(["S21", ""]);
  });
});
