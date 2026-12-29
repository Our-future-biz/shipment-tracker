import { describe, expect, it } from "vitest";
import { APIError, ErrCode } from "./api";
import { changedMeanwhile, saveProblem } from "./changedMeanwhile";

const refused = (changed: unknown) => new APIError(409, { code: ErrCode.Aborted, message: "CZ1 was changed meanwhile", details: { changed } });

describe("a save refused because someone changed the field meanwhile (CU30 #58)", () => {
  it("says what the field is now and keeps the value typed", () => {
    expect(saveProblem(refused([{ field: "mrn", now: "26CZ51000012345678" }]), "MRN Number", "26CZ51000012345679")).toBe(
      'Someone else changed this shipment meanwhile: MRN Number is now "26CZ51000012345678". Your MRN Number ("26CZ51000012345679") was not saved. If it is still right, enter it again.',
    );
    expect(saveProblem(refused([{ field: "mrn", now: "" }]), "MRN Number", "")).toContain("is now empty. Your MRN Number (empty)");
  });

  it("names the other field the save was held to, a deadline as the screens show it and never an id", () => {
    const labels = { customsDeadline: "Customs Deadline", principalPartyId: "Principal Party" };
    expect(saveProblem(refused([{ field: "customsDeadline", now: "2026-12-28 10:00" }]), "Customs Priority", "Standard", labels)).toContain('Customs Deadline is now "28.12.2026 10:00"');
    expect(saveProblem(refused([{ field: "eta", now: "2026-12-28" }]), "ETA", "2026-12-29")).toContain('ETA is now "28.12.2026". Your ETA ("29.12.2026")');
    expect(saveProblem(refused([{ field: "principalPartyId", now: "3c1e2f0a" }]), "Principal Party", "Alfa", labels)).toContain("Principal Party is now another one");
  });

  it("names the company a link is now, once with its name, and a value in the screen's words", () => {
    const both = [{ field: "shipperId", now: "3c1e2f0a", name: "Beta" }, { field: "shipper", now: "Beta" }];
    expect(saveProblem(refused(both), "Shipper", "Alfa")).toContain('meanwhile: Shipper is now "Beta". Your Shipper ("Alfa")');
    expect(saveProblem(refused([{ field: "status", now: "Arrived [IMP]" }]), "Shipment Status", "Booked [IMP]", {}, (v) => v.replace(" [IMP]", ""))).toContain(
      'is now "Arrived". Your Shipment Status ("Booked")',
    );
  });
});

describe("any other refused save", () => {
  it("gives the server's reason, and a sentence when the server could not be reached (CU30 #91)", () => {
    expect(saveProblem(new APIError(404, { code: ErrCode.NotFound, message: "Shipment not found" }), "Customs Status", "x")).toBe("Could not save Customs Status: Shipment not found");
    expect(saveProblem(new TypeError("Failed to fetch"), "MRN Number", "x")).toBe("Could not save MRN Number: the server could not be reached");
    expect(changedMeanwhile(new APIError(409, { code: ErrCode.Aborted, message: "other" }))).toEqual([]);
  });
});
