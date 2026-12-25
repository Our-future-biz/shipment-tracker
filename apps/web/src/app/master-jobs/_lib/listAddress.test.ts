import { describe, expect, it } from "vitest";
import { boxText, etdRange, listParamsOf, openParams } from "./listAddress";

describe("a master job opened over the list", () => {
  it("keeps the list's search and filters, and gives them back exactly on the way back", () => {
    const list = "q=abc+d&load=Full+Load&etd=2027-01-01%2C";
    const open = openParams(`?${list}`, "m1");
    expect(open.get("open")).toBe("m1");
    open.set("tab", "costs");
    expect(listParamsOf(`?${open.toString()}`).toString()).toBe(list);
  });

  it("opens on its first tab", () => {
    expect(openParams("open=m1&tab=costs", "m2").toString()).toBe("open=m2");
  });
});

describe("the search box's own text", () => {
  it("is kept while the address is still on its way, also past an older one", () => {
    expect(boxText("abc", "", "abc")).toBe("abc");
    expect(boxText("abc", "a", "abc")).toBe("abc");
  });

  it("gives way once the address has it, so the menu's emptied address empties the box (MJ30-0168)", () => {
    expect(boxText("TSTMBL02", "TSTMBL02", "TSTMBL02")).toBeNull();
    expect(boxText(null, "", "")).toBeNull();
  });

  it("gives way to an address changed by something else before it arrived", () => {
    expect(boxText("abc", "", "")).toBeNull();
    expect(boxText("abc", "x", "x")).toBeNull();
  });
});

describe("the ETD range of the address", () => {
  it("reads both days, or one", () => {
    expect(etdRange("2027-01-01,2027-01-31")).toEqual(["2027-01-01", "2027-01-31"]);
    expect(etdRange(",2027-01-31")).toEqual(["", "2027-01-31"]);
    expect(etdRange("2027-01-01,")).toEqual(["2027-01-01", ""]);
    expect(etdRange("")).toEqual(["", ""]);
  });

  it("leaves out what is no real day (MJ30-0180)", () => {
    expect(etdRange("abc,def")).toEqual(["", ""]);
    expect(etdRange("2027-02-30,2027-03-01")).toEqual(["", "2027-03-01"]);
  });
});
