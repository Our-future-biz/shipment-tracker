import { describe, expect, it } from "vitest";
import { shortCountProblem, tallyReceives } from "./containerPlan";
import { exportReceiptPrefill } from "../floor/_components/FloorExportReceipt";
import { MAILTO_BODY_MAX, mailBody } from "../_components/remeasurement/SendToSupplierModal";

// Owl Council 2, step 7: the web's copies of the floor's rules (the server's floorRules.test.ts holds the same cases).

describe("a house marked Short is received with what came (W2)", () => {
  it("the tally receives a tick, and a Short with the colli counted", () => {
    expect(tallyReceives("received", null)).toBe(true);
    expect(tallyReceives("short", 7)).toBe(true);
    expect(tallyReceives("short", null)).toBe(false);
    expect(tallyReceives("short", 0)).toBe(false);
    expect(tallyReceives("not_arrived", 0)).toBe(false);
    expect(tallyReceives("", null)).toBe(false);
    expect(tallyReceives(undefined, undefined)).toBe(false);
  });

  it("Short is counted, more than none, fewer than expected", () => {
    expect(shortCountProblem(7, 10)).toBe("");
    expect(shortCountProblem(null, 10)).toMatch(/Enter the colli counted/);
    expect(shortCountProblem(0, 10)).toMatch(/Not arrived/);
    expect(shortCountProblem(10, 10)).toMatch(/tick the house Received/);
    expect(shortCountProblem(3, 0)).toBe("");
  });
});

describe("the export receipt (W5)", () => {
  it("offers the exception its count or its condition asks for", () => {
    expect(exportReceiptPrefill(8, { pieces: 8, condition: "Good", location: "" })).toBeNull();
    expect(exportReceiptPrefill(8, { pieces: 7, condition: "Good", location: "" })).toEqual({ type: "Short", pieces: 1 });
    expect(exportReceiptPrefill(8, { pieces: 10, condition: "Damaged packaging", location: "" })).toEqual({ type: "Over", pieces: 2 });
    expect(exportReceiptPrefill(8, { pieces: 8, condition: "Damaged packaging", location: "" })).toEqual({ type: "Damaged", pieces: 1 });
    // The expected colli are not known: only the condition can ask.
    expect(exportReceiptPrefill(0, { pieces: 5, condition: "Good", location: "" })).toBeNull();
  });
});

describe("a warehouse message opened in the mail program (S3)", () => {
  it("is cut when a link cannot carry it, and says to copy the rest", () => {
    expect(mailBody("short text")).toBe("short text");
    const long = "x".repeat(MAILTO_BODY_MAX + 500);
    const cut = mailBody(long);
    expect(cut.startsWith("x".repeat(MAILTO_BODY_MAX))).toBe(true);
    expect(cut).toMatch(/use Copy and paste it\]$/);
    expect(cut.length).toBeLessThan(long.length);
  });
});
