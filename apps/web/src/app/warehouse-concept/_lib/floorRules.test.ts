import { describe, expect, it } from "vitest";
import { shortCountProblem, tallyReceives } from "./containerPlan";
import { exportReceiptPrefill, exportReceiptShort } from "../floor/_components/FloorExportReceipt";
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
    // Test Council S3-Q1: a shortage is no longer offered ("Not now" skipped it) - the server opens its Short with the receipt.
    expect(exportReceiptPrefill(8, { pieces: 7, condition: "Good", location: "" })).toBeNull();
    expect(exportReceiptShort(8, 7)).toBe(1);
    expect(exportReceiptShort(8, 8)).toBe(0);
    expect(exportReceiptShort(8, 10)).toBe(0);
    expect(exportReceiptShort(0, 5)).toBe(0);
    // Short and damaged: the Short is opened, the damage is still asked about.
    expect(exportReceiptPrefill(8, { pieces: 7, condition: "Damaged packaging", location: "" })).toEqual({ type: "Damaged", pieces: 1 });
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

  // Test Council S3-12: the text was cut by its letters, not by what the link carries.
  it("is cut by what the link carries: a long Czech message still makes a link a mail program takes", () => {
    const line = "Přeměření zásilky: skutečná hmotnost je vyšší než deklarovaná, žádáme o potvrzení.\n";
    const czech = line.repeat(20);
    const cut = mailBody(czech);
    expect(cut).toMatch(/use Copy and paste it\]$/);
    const kept = cut.slice(0, cut.indexOf("\n\n[…"));
    expect(encodeURIComponent(kept.replace(/\n/g, "\r\n")).length).toBeLessThanOrEqual(MAILTO_BODY_MAX);
    // The whole link (address, subject and the note included) stays under what Outlook takes.
    expect(`mailto:sklad@example.cz?subject=${encodeURIComponent("Přeměření WCZ2026000123")}&body=${encodeURIComponent(cut.replace(/\n/g, "\r\n"))}`.length).toBeLessThan(1900);
    // It starts as the message does, and a short Czech message is not touched.
    expect(czech.startsWith(kept)).toBe(true);
    expect(mailBody(line)).toBe(line);
  });
});
