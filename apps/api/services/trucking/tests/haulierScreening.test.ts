import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
import { screeningIssues, screeningStop } from "../lib/haulierScreening";
import { screeningReasons } from "../lib/consignmentRules";

// Sanctions screening of hauliers and customers (Owl Council 3, C7).
describe("a haulier's sanctions screening", () => {
  it("a match or a possible match blocks; not screened, due again or not read warns; clear says nothing", () => {
    expect(screeningIssues("match")).toEqual([expect.objectContaining({ code: "screening_match", severity: "block" })]);
    expect(screeningIssues("possible_match")).toEqual([expect.objectContaining({ code: "screening_possible_match", severity: "block" })]);
    expect(screeningIssues("none")).toEqual([expect.objectContaining({ code: "not_screened", severity: "warn" })]);
    expect(screeningIssues("due")).toEqual([expect.objectContaining({ code: "screening_due", severity: "warn" })]);
    expect(screeningIssues("unread")).toEqual([expect.objectContaining({ code: "screening_unread", severity: "warn" })]);
    expect(screeningIssues("clear")).toEqual([]);
    expect(screeningIssues(undefined)).toEqual([]);
  });

  it("stops money or goods for a hit, or when it cannot be read", () => {
    expect(screeningStop("match", "Bravo")).toMatch(/^Bravo: its sanctions screening found a match/);
    expect(screeningStop("unread", "Bravo")).toMatch(/could not be read/);
    expect(screeningStop("none", "Bravo")).toBeNull();
    expect(screeningStop("clear", "Bravo")).toBeNull();
  });

  it("Needs attention names the customer and the haulier before the pick-up", () => {
    expect(screeningReasons({ customer: "none", haulier: "match", haulierName: "Bravo" })).toEqual([
      "Customer: not screened against the sanctions lists",
      "Bravo: its sanctions screening found a match",
    ]);
    expect(screeningReasons({ customer: "clear", haulier: "unread", haulierName: "Bravo" })).toEqual([]);
    expect(screeningReasons(undefined)).toEqual([]);
  });
});
