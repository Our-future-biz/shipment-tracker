import { describe, expect, it } from "vitest";
import { selfClosedComment } from "../lib/selfClosed";
import { customsOfficeForProcedure, customsOfficeLockRefusal, customsOfficeRefusal, overtakenAnswer } from "../lib/customsOffice";

const OFFICE = "CZ100000 Celní úřad v Brně, Brno";

describe("overtakenAnswer: a request the shipment has overtaken", () => {
  const asked = { fromOffice: OFFICE, toOffice: "CZ200000 Liberec" };
  const now = (customsOffice: string, customsProcedure = "T1") => ({ customsOffice, customsProcedure });

  it("still stands while the shipment has the office it was asked about", () => {
    expect(overtakenAnswer(asked, now(OFFICE), "Marie")).toBeNull();
  });

  it("is granted when the office asked for is the one there now", () => {
    expect(overtakenAnswer(asked, now("CZ200000 Liberec"), "Marie")).toEqual({ status: "approved", comment: selfClosedComment("Marie changed the Customs Office directly on the shipment") });
  });

  it("is closed with why when it is another office, or none", () => {
    expect(overtakenAnswer(asked, now("CZ300000 Plzeň"), "Marie")).toEqual({ status: "rejected", comment: selfClosedComment("Closed by itself: Marie changed the Customs Office to CZ300000 Plzeň meanwhile") });
    expect(overtakenAnswer(asked, now("", "SCP"), "")).toEqual({ status: "rejected", comment: selfClosedComment("Closed by itself: Somebody changed the Customs Procedure to SCP meanwhile, so the shipment has no Customs Office") });
  });
});

describe("customsOfficeLockRefusal", () => {
  const chosen = { customsProcedure: "T1", customsOffice: OFFICE };

  it("lets a regular user choose the first office", () => {
    expect(customsOfficeLockRefusal({ customsProcedure: "T1", customsOffice: "" }, { customsOffice: OFFICE }, "user")).toBeNull();
    expect(customsOfficeLockRefusal({ customsProcedure: "", customsOffice: "" }, { customsProcedure: "SCP" }, "user")).toBeNull();
  });

  it("refuses a regular user changing or clearing a chosen office", () => {
    expect(customsOfficeLockRefusal(chosen, { customsOffice: "CZ200000 Liberec" }, "user")).toContain("manager's approval");
    expect(customsOfficeLockRefusal(chosen, { customsOffice: "" }, "user")).toContain("manager's approval");
  });

  it("refuses a regular user leaving T1 once the office is chosen, as that would clear it", () => {
    expect(customsOfficeLockRefusal(chosen, { customsProcedure: "SCP" }, "user")).toContain("only a manager");
    expect(customsOfficeLockRefusal(chosen, { customsProcedure: "" }, "user")).toContain("only a manager");
  });

  it("leaves a regular user's other edits alone, and a write of what is already there", () => {
    expect(customsOfficeLockRefusal(chosen, {}, "user")).toBeNull();
    expect(customsOfficeLockRefusal(chosen, { customsOffice: OFFICE, customsProcedure: "T1" }, "user")).toBeNull();
  });

  it("does not hold a manager to it", () => {
    for (const role of ["manager", "admin", "superadmin"]) {
      expect(customsOfficeLockRefusal(chosen, { customsOffice: "CZ200000 Liberec" }, role)).toBeNull();
      expect(customsOfficeLockRefusal(chosen, { customsProcedure: "SCP" }, role)).toBeNull();
    }
  });
});

describe("customsOfficeForProcedure", () => {
  it("leaves the office of a T1 alone", () => {
    expect(customsOfficeForProcedure("T1", OFFICE)).toEqual({});
    expect(customsOfficeForProcedure(" t1 ", OFFICE)).toEqual({});
    expect(customsOfficeForProcedure("T1", "")).toEqual({});
  });

  it("clears the office under any other procedure", () => {
    for (const procedure of ["SCP", "JSD", "C-Goods", "", null, undefined]) {
      expect(customsOfficeForProcedure(procedure, OFFICE)).toEqual({ customsOffice: "" });
    }
  });

  it("changes nothing where there is no office to clear", () => {
    expect(customsOfficeForProcedure("SCP", "")).toEqual({});
    expect(customsOfficeForProcedure("SCP", null)).toEqual({});
    expect(customsOfficeForProcedure("SCP", undefined)).toEqual({});
  });
});

describe("customsOfficeRefusal", () => {
  it("takes an office from the list, or none", () => {
    expect(customsOfficeRefusal(OFFICE)).toBeNull();
    expect(customsOfficeRefusal(` ${OFFICE} `)).toBeNull();
    expect(customsOfficeRefusal("")).toBeNull();
    expect(customsOfficeRefusal(undefined)).toBeNull();
    expect(customsOfficeRefusal(null)).toBeNull();
  });

  it("refuses a typed one, and one taken off the list", () => {
    expect(customsOfficeRefusal("Praha")).toMatch(/from the list/);
    expect(customsOfficeRefusal("CZ51 Praha")).toMatch(/from the list/);
    expect(customsOfficeRefusal("CZ101000 Odbor CÚ kanceláře CÚ, Brno")).toMatch(/from the list/);
  });

  it("lets a shipment keep the office it holds, also one taken off the list since", () => {
    const removed = "CZ101000 Odbor CÚ kanceláře CÚ, Brno";
    expect(customsOfficeRefusal(removed, removed)).toBeNull();
    expect(customsOfficeRefusal("CZ51 Praha", OFFICE)).toMatch(/from the list/);
  });
});
