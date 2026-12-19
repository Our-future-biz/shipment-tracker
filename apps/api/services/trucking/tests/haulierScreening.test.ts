import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
const customers = vi.hoisted(() => ({ _internalScreeningOf: vi.fn() }));
vi.mock("~encore/clients", () => ({ customers }));
import { newHaulierScreeningRefusal, screeningIssues, screeningStop } from "../lib/haulierScreening";
import { screeningReasons } from "../lib/consignmentRules";
import { screeningsOf } from "../services/screeningRead";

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

  it("a new haulier is approved only once screened and clear (Owl Council 4, F11)", () => {
    expect(newHaulierScreeningRefusal("clear")).toBeNull();
    expect(newHaulierScreeningRefusal("none")).toMatch(/^Screen it against the sanctions lists first/);
    for (const state of ["due", "changed", "match", "possible_match", "unread", undefined] as const) expect(newHaulierScreeningRefusal(state)).toBeTruthy();
  });

  it("stops money or goods for a hit, or when it cannot be read", () => {
    expect(screeningStop("match", "Bravo")).toMatch(/^Bravo: its sanctions screening found a match/);
    expect(screeningStop("unread", "Bravo")).toMatch(/could not be read/);
    expect(screeningStop("none", "Bravo")).toBeNull();
    expect(screeningStop("clear", "Bravo")).toBeNull();
  });

  it("Needs attention names the customer and the haulier before the pick-up", () => {
    expect(screeningReasons({ customer: "none", haulier: "match", haulierName: "Bravo" })).toEqual([
      { text: "Customer: not screened against the sanctions lists", hit: false },
      // A match stops the order: urgent, and in the cards of Trucking → Managers.
      { text: "Bravo: its sanctions screening found a match", hit: true },
    ]);
    expect(screeningReasons({ customer: "clear", haulier: "unread", haulierName: "Bravo" })).toEqual([]);
    expect(screeningReasons(undefined)).toEqual([]);
  });

  // Review money minor 14: a haulier renamed, or given another VAT number or country, after a clear
  // screening is due again - and says why, not "over a year old".
  it("says a haulier changed since its clear screening was changed, still a warning under the code for due again", () => {
    const [issue] = screeningIssues("changed");
    expect(issue).toEqual({ code: "screening_due", severity: "warn", message: "Its name, VAT number or country changed after its sanctions screening: screen it again in the Customer Database" });
    expect(issue!.message).not.toMatch(/year/);
    expect(screeningStop("changed", "Bravo")).toBeNull();
    expect(screeningReasons({ customer: "changed", haulier: "due", haulierName: "Bravo" })).toEqual([
      { text: "Customer: its name, VAT number or country changed after its sanctions screening", hit: false },
      { text: "Bravo: its sanctions screening is over a year old", hit: false },
    ]);
  });

  it("reads a screening whose clear result was taken off as changed, and one over a year old as due", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-27T10:00:00Z"));
    customers._internalScreeningOf.mockResolvedValue({
      parties: [
        { id: "h-renamed", companyName: "Bravo Trans", result: "", screenedAt: "2026-11-02T08:00:00.000Z" },
        { id: "h-old", companyName: "Charlie Cargo", result: "clear", screenedAt: "2025-10-01T08:00:00.000Z" },
        { id: "h-clear", companyName: "Delta Log", result: "clear", screenedAt: "2026-10-01T08:00:00.000Z" },
      ],
    });
    try {
      const read = await screeningsOf(["h-renamed", "h-old", "h-clear", "h-unknown"]);
      expect(Object.fromEntries(read)).toEqual({ "h-renamed": "changed", "h-old": "due", "h-clear": "clear", "h-unknown": "none" });
    } finally {
      vi.useRealTimers();
    }
  });
});
