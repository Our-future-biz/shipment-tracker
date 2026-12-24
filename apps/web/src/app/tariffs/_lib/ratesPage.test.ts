import { describe, expect, it } from "vitest";
import { versionValidityText } from "./commonLayoutForm";
import { emptyRowsText, pageWithin, rangeText } from "./ratesPage";

describe("a table of prices read a page at a time", () => {
  it("goes back to the last page there is when the rows are fewer than before", () => {
    expect(pageWithin(8, 40, 50)).toBe(1);
    expect(pageWithin(3, 101, 50)).toBe(3);
    expect(pageWithin(4, 101, 50)).toBe(3);
    expect(pageWithin(2, 0, 50)).toBe(1);
  });

  it("writes every figure of the range alike", () => {
    expect(rangeText(1120, [1101, 1120])).toBe("1,101–1,120 of 1,120");
  });

  it("says nothing was read only when that is known", () => {
    expect(emptyRowsText({ read: false, failed: false, filtered: false }, "prices")).toBe("Loading…");
    expect(emptyRowsText({ read: false, failed: true, filtered: true }, "rates")).toBe("The rates could not be loaded.");
    expect(emptyRowsText({ read: true, failed: false, filtered: false }, "prices")).toBe("No rows were read.");
    expect(emptyRowsText({ read: true, failed: false, filtered: true }, "rates")).toBe("No rates match.");
  });
});

describe("versionValidityText", () => {
  const layout = { validFrom: "2026-01-01", validTo: "2026-12-31" };

  it("gives the version's own dates, and the file's where a manager changed them", () => {
    expect(versionValidityText({ ...layout, layout })).toBe("01.01.2026 – 31.12.2026");
    expect(versionValidityText({ validFrom: "2026-01-01", validTo: "2026-11-30", layout })).toBe("01.01.2026 – 30.11.2026 (in the file: 01.01.2026 – 31.12.2026)");
  });
});
