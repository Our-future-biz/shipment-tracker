import { describe, expect, it } from "vitest";
import type { BoxUtilization } from "./boxUtilization";
import { exportMrnOf, exportMrnWords, loadedWithoutMrn, noMrnWords, restWithoutMrn } from "./customs";

const row = (jobNumber: string, loadState: string, exportMrn?: "given" | "missing", counted = true) => ({ shipmentId: jobNumber, jobNumber, loadState, exportMrn, counted }) as unknown as BoxUtilization["rows"][number];
const rows = [row("CZ1", "booked", "missing"), row("CZ2", "in_hub", "given"), row("CZ3", "loaded", "missing"), row("CZ4", "short_shipped", "missing"), row("CZ5", "booked"), row("CZ6", "booked", "missing", false)];

describe("the customs facts of a box (Council Outlay 19, C5)", () => {
  it("counts the cargo in the box that wants an export MRN and has none; nothing where none wants one", () => {
    expect(exportMrnOf(rows)).toEqual({ missing: 2, of: 3 });
    expect(exportMrnOf([row("CZ5", "booked")])).toBeNull();
    expect([exportMrnWords({ missing: 4, of: 12 }), exportMrnWords({ missing: 0, of: 12 }), exportMrnWords(null)]).toEqual(["4 of 12 without export MRN", "", ""]);
  });

  it("asks why only of those now marked Loaded: not of one Loaded already, nor of one with its MRN", () => {
    expect(loadedWithoutMrn(rows, ["CZ1", "CZ2", "CZ3", "CZ5"])).toEqual(["CZ1"]);
    expect(loadedWithoutMrn(rows, ["CZ4"])).toEqual(["CZ4"]);
    expect(restWithoutMrn(rows)).toEqual(["CZ1"]);
    expect([noMrnWords(["CZ1"]), noMrnWords(["CZ1", "CZ4"])]).toEqual(["CZ1 has no export MRN.", "CZ1, CZ4 have no export MRN."]);
  });
});
