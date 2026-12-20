import { describe, expect, it } from "vitest";
import { dayNotPast } from "./promise";

describe("the days a promised or redelivery day may take", () => {
  it("are today and later on the company's calendar, whatever the browser's clock says", () => {
    // 23:30 in London on 20.12. is already the 21st in Prague: the server refuses the 20th.
    const today = "2026-12-21";
    expect([dayNotPast("2026-12-20", today), dayNotPast("2026-12-21", today), dayNotPast("2027-01-04", today)]).toEqual([false, true, true]);
  });
});
