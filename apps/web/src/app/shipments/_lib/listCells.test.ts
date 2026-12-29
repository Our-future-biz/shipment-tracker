import { describe, expect, it } from "vitest";
import type { ShipmentItem } from "@/hooks/useShipments";
import { NO_NAMES } from "@/lib/personNames";
import type { ListMoney } from "@/hooks/useShipmentListMoney";
import { cellText, csvFileName, csvRows, passesFilter, type MoneyOf } from "./listCells";

const NO_COSTS: MoneyOf = () => ({ state: "none" });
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
      NO_COSTS,
    );
    expect(rows[0]).toHaveLength(3);
    expect(rows[1]).toEqual(["CZ00000001", "24.12.2026 10:00", "22.12.2026"]);
    expect(rows[2]).toEqual(["CZ00000001", "", ""]);
  });

  it("writes a figure with a decimal comma, and an HS code as the text it is (owner's decision, 29 Dec 2026)", () => {
    const rows = csvRows([job({ totalVolumeCbm: "12.5000", hsCode: "8471.30" })], ["totalVolumeCbm", "hsCode"], NO_NAMES, NO_COSTS);
    expect(rows[1]).toEqual(["12,5", "8471.30"]);
  });
});

describe("a column filter", () => {
  it("finds a master job by its reference with other letters or none (MJ30-1499)", () => {
    const s = job({ masterJobMczNumber: "MCZFULL00000313" });
    const found = (value: string) => passesFilter(s, { key: "masterJob", value }, NO_NAMES, NO_COSTS);
    for (const value of ["MCZ00000313", "mcz00000313", "MCZFULL00000313", "00000313", "MCZ000003"]) expect(found(value)).toBe(true);
    expect(found("MCZ00000314")).toBe(false);
    expect(passesFilter(job({ masterJobMczNumber: "" }), { key: "masterJob", value: "MCZ00000313" }, NO_NAMES, NO_COSTS)).toBe(false);
  });

  it("finds a date as it is shown and as it is stored", () => {
    const s = job({ customsDeadline: "2026-12-24 10:00" });
    for (const value of ["24.12.2026", "2026-12-24"]) expect(passesFilter(s, { key: "customsDeadline", value }, NO_NAMES, NO_COSTS)).toBe(true);
    expect(passesFilter(s, { key: "customsDeadline", value: "25.12.2026" }, NO_NAMES, NO_COSTS)).toBe(false);
  });
});

describe("the money columns (fault 18)", () => {
  // The stored figures stand on the shipment still: nothing of them is shown.
  const rows = ["a", "b", "c", "d"].map((id) => job({ id, jobNumber: id, selling: "999.00", buying: "111.00" }));
  const money: Record<string, ListMoney> = {
    a: { state: "known", currency: "EUR", selling: 1250, buying: 1300.5, profit: -50.5 },
    b: { state: "none" },
    c: { state: "no-rate", currencies: ["GBP"] },
    d: { state: "hidden" },
  };
  const moneyOf: MoneyOf = (id) => money[id]!;

  it("read as the Quote card writes them, in the shipment's currency", () => {
    expect(["selling", "buying", "profit"].map((key) => cellText(rows[0]!, key, NO_NAMES, moneyOf))).toEqual(["1,250.00 EUR", "1,300.50 EUR", "-50.50 EUR"]);
    expect(rows.slice(1).map((s) => cellText(s, "selling", NO_NAMES, moneyOf))).toEqual(["", "No ČNB rate for GBP", "not shown"]);
  });

  it("go into the file as figures to add up, their currency in a column after them", () => {
    expect(csvRows(rows, ["jobNumber", "selling", "profit", "hsCode"], NO_NAMES, moneyOf)).toEqual([
      ["Internal Reference", "Selling total", "Profit", "Currency", "HS Code"],
      ["a", "1250,00", "-50,50", "EUR", ""],
      ["b", "", "", "", ""],
      ["c", "No ČNB rate for GBP", "No ČNB rate for GBP", "", ""],
      ["d", "not shown", "not shown", "", ""],
    ]);
  });

  it("are found by a filter as shown and without the comma, never by a stored figure", () => {
    const found = (value: string) => rows.filter((s) => passesFilter(s, { key: "selling", value }, NO_NAMES, moneyOf)).map((s) => s.id);
    expect(found("1,250")).toEqual(["a"]);
    expect(found("1250")).toEqual(["a"]);
    expect(found("999")).toEqual([]);
  });
});
