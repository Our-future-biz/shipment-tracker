import { describe, expect, it } from "vitest";
import { rightsChange } from "./departmentRights";

describe("what a department's name decides", () => {
  it("is said when a rename or a removal takes it away", () => {
    expect(rightsChange("Sales CZ", "Obchod")).toMatch(/lose Job Profit.*Sales owner/);
    expect(rightsChange("Sales CZ", null)).toMatch(/lose Job Profit/);
    expect(rightsChange("Invoicing", "Fakturace")).toMatch(/no longer mark the quantities checked/);
  });

  it("is said when a rename gives it", () => {
    expect(rightsChange("Obchod", "Air Sales")).toMatch(/get Job Profit/);
    expect(rightsChange("Fakturace", "Invoices")).toMatch(/can mark the quantities checked/);
  });

  it("is not mentioned when the name decides nothing or stays of its kind", () => {
    expect(rightsChange("Sea Import", null)).toBe("");
    expect(rightsChange("Sales", "Sales CZ")).toBe("");
    expect(rightsChange("Sea Import", "Sea Export")).toBe("");
  });
});
