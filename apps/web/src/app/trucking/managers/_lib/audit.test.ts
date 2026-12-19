import { describe, expect, it } from "vitest";
import { auditLabel, auditNote } from "./audit";

describe("the audit line of Trucking → Managers", () => {
  it("names a figure, and one it does not know by its key", () => {
    expect([auditLabel("stamp_voided"), auditLabel("gate_voided")]).toEqual(["Stamps voided", "Gate voided"]);
  });
  it("says when the list is cut", () => {
    expect([auditNote({ rows: [1], capped: false }), auditNote({ rows: [1, 2], capped: true })]).toEqual(["1 row", "The newest 2 are listed: there were more"]);
  });
});
