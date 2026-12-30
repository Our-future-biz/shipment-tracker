import { describe, expect, it } from "vitest";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { copyFromGroups, copyFromLabel } from "./copyFrom";

const job = (id: string, over: Partial<MasterJobItem> = {}) =>
  ({ id, mczNumber: `MCZ-${id}`, shippingLine: "Maersk", pol: "Shanghai", pod: "Hamburg", freightMode: "Sea Freight", tradeDirection: "Import", estimatedDeparture: null, ...over }) as MasterJobItem;

describe("which master jobs the estimates are copied from (Council Outlay 17, M4)", () => {
  it("offers those of the same line and route first, itself never", () => {
    const groups = copyFromGroups(job("1"), [job("1"), job("2", { shippingLine: " maersk ", pol: "SHANGHAI" }), job("3", { pod: "Rotterdam" }), job("4", { shippingLine: "MSC" })]);
    expect(groups.map((g) => [g.label, g.options.map((o) => o.value)])).toEqual([["Same line and route", ["2"]], ["Other master jobs", ["3", "4"]]]);
  });

  it("matches nothing by fields that are empty", () => {
    const blank = { shippingLine: "", pol: "", pod: "" };
    expect(copyFromGroups(job("1", blank), [job("2", blank)]).map((g) => g.label)).toEqual(["Other master jobs"]);
  });

  it("names each by its number, line, route and ETD", () => {
    expect(copyFromLabel(job("2", { estimatedDeparture: "2026-12-28" }))).toBe("MCZ-2 · Maersk · Shanghai → Hamburg · ETD 28.12.2026");
    expect(copyFromLabel(job("2", { shippingLine: "", pod: "" }))).toBe("MCZ-2 · Shanghai → ?");
  });
});
