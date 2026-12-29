import { describe, expect, it } from "vitest";
import type { ShipmentItem } from "@/hooks/useShipments";
import { NO_NAMES } from "@/lib/personNames";
import { csvFileName, csvRows, passesFilter } from "./listCells";

const job = (over: Partial<ShipmentItem>) => ({ id: "1", jobNumber: "CZ00000001", ...over }) as ShipmentItem;

describe("the CSV file of a list (CU30 #63)", () => {
  it("is named after the list it comes from", () => {
    expect(csvFileName(undefined, "2026-12-24")).toBe("shipments-2026-12-24.csv");
    expect(csvFileName("customs", "2026-12-24")).toBe("customs-2026-12-24.csv");
  });

  it("holds the dates as the list shows them, the empty ones empty", () => {
    const rows = csvRows(
      [job({ customsDeadline: "2026-12-24 10:00", estimatedArrival: "2026-12-22" }), job({ customsDeadline: "", estimatedArrival: "" })],
      ["jobNumber", "customsDeadline", "estimatedArrival"],
      NO_NAMES,
    );
    expect(rows[0]).toHaveLength(3);
    expect(rows[1]).toEqual(["CZ00000001", "24.12.2026 10:00", "22.12.2026"]);
    expect(rows[2]).toEqual(["CZ00000001", "", ""]);
  });

  it("writes a figure with a decimal comma, and an HS code as the text it is (owner's decision, 29 Dec 2026)", () => {
    const rows = csvRows([job({ totalVolumeCbm: "12.5000", selling: "1210.50", hsCode: "8471.30" })], ["totalVolumeCbm", "selling", "hsCode"], NO_NAMES);
    expect(rows[1]).toEqual(["12,5", "1210,50", "8471.30"]);
  });
});

describe("a column filter", () => {
  it("finds a master job by its reference with other letters or none (MJ30-1499)", () => {
    const s = job({ masterJobMczNumber: "MCZFULL00000313" });
    const found = (value: string) => passesFilter(s, { key: "masterJob", value }, NO_NAMES);
    for (const value of ["MCZ00000313", "mcz00000313", "MCZFULL00000313", "00000313", "MCZ000003"]) expect(found(value)).toBe(true);
    expect(found("MCZ00000314")).toBe(false);
    expect(passesFilter(job({ masterJobMczNumber: "" }), { key: "masterJob", value: "MCZ00000313" }, NO_NAMES)).toBe(false);
  });

  it("finds a date as it is shown and as it is stored", () => {
    const s = job({ customsDeadline: "2026-12-24 10:00" });
    for (const value of ["24.12.2026", "2026-12-24"]) expect(passesFilter(s, { key: "customsDeadline", value }, NO_NAMES)).toBe(true);
    expect(passesFilter(s, { key: "customsDeadline", value: "25.12.2026" }, NO_NAMES)).toBe(false);
  });
});
