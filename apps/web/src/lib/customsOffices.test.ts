import { describe, expect, it } from "vitest";
import { CUSTOMS_OFFICES, customsProcedureLocked, dropsCustomsOffice, namesCustomsOffice } from "./customsOffices";
// The server keeps the same list and refuses an office not on it (shipments lib/customsOfficeList).
import { CUSTOMS_OFFICES as SERVER_OFFICES } from "../../../api/services/shipments/lib/customsOfficeList";

describe("the customs office list", () => {
  it("holds the 49 offices the company works with, each a code and a name, each once", () => {
    expect(CUSTOMS_OFFICES).toHaveLength(49);
    for (const office of CUSTOMS_OFFICES) expect(office).toMatch(/^CZ\d{6} \S/);
    expect(new Set(CUSTOMS_OFFICES.map((office) => office.slice(0, 8))).size).toBe(49);
  });

  it("keeps the names as the customs administration writes them", () => {
    expect(CUSTOMS_OFFICES).toContain("CZ100000 Celní úřad v Brně, Brno");
    expect(CUSTOMS_OFFICES).toContain("CZ521050 Oddělení CÚ celní Uhříněves, Praha 10");
  });
});

describe("namesCustomsOffice", () => {
  it("is T1 only", () => {
    expect(namesCustomsOffice("T1")).toBe(true);
    expect(namesCustomsOffice(" t1 ")).toBe(true);
    for (const other of ["SCP", "JSD", "C-Goods", "", null, undefined]) expect(namesCustomsOffice(other)).toBe(false);
  });
});

describe("dropsCustomsOffice (CU30 #24)", () => {
  const job = { customsProcedure: "T1", customsOffice: "CZ100000 Celní úřad v Brně, Brno" };
  it("is a T1 with its office chosen given another procedure, or none", () => {
    for (const next of ["IM4", "", "C-Goods"]) expect(dropsCustomsOffice("customsProcedure", next, job)).toBe(true);
  });
  it("is nothing to ask about without an office, staying T1, or for another field", () => {
    expect(dropsCustomsOffice("customsProcedure", "IM4", { ...job, customsOffice: "" })).toBe(false);
    expect(dropsCustomsOffice("customsProcedure", "T1", job)).toBe(false);
    expect(dropsCustomsOffice("mrn", "", job)).toBe(false);
  });
});

describe("customsProcedureLocked", () => {
  const office = "CZ510000 Celní úřad pro hlavní město Prahu, Praha";

  it("fixes a T1 with its office chosen for whoever may not change the office", () => {
    expect(customsProcedureLocked("T1", office, false)).toBe(true);
    expect(customsProcedureLocked("T1", office, true)).toBe(false);
  });

  it("leaves it open before an office is chosen, and off T1", () => {
    expect(customsProcedureLocked("T1", "", false)).toBe(false);
    expect(customsProcedureLocked("T1", null, false)).toBe(false);
    expect(customsProcedureLocked("SCP", office, false)).toBe(false);
  });
});

describe("the list the server keeps", () => {
  it("is this one, office for office", () => {
    expect([...CUSTOMS_OFFICES]).toEqual([...SERVER_OFFICES]);
  });
});
