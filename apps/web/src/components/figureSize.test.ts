import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { figureSizeClass } from "./figureSize";

describe("figureSizeClass", () => {
  const smallest = (value: Parameters<typeof figureSizeClass>[0]) => Number(/clamp\((\d+)px/.exec(figureSizeClass(value))![1]);

  it("keeps a short figure large and makes room for a long number, whatever its currency", () => {
    expect([17, "33.3%", "12,500 CZK", "—"].map(smallest)).toEqual([16, 16, 16, 16]);
    expect(["123,456.70 CZK", "1,234,567.80 CZK"].map(smallest)).toEqual([12, 12]);
    expect(["149,450,515.30 CZK", "−26,123,890.02 CZK"].map(smallest)).toEqual([9, 9]);
  });

  it("reads the figure inside a tooltip's span", () => expect([createElement("span", { title: "Why" }, "—"), createElement("span", null, "123,558,290 CZK")].map(smallest)).toEqual([16, 12]));

  it("takes a list of amounts as a long figure", () => expect(smallest(["a", "b"])).toBe(9));
});
