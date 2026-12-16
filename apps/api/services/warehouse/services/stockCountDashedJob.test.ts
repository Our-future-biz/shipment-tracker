import { describe, expect, it } from "vitest";
import { codeKey, lineOfScan, linesOfCode, withScan, type CountableLine } from "./stockCount";
import type { StockCountLine } from "../schemas/warehouseStock.schema";

// A manual stock line whose House job has dashes (TEST-CNT-1): the phone reads a scan without its
// dashes ("TESTCNT1"), so the server compares both sides the same way (WHC-1531).

const line = (id: string, job: string, more: Partial<CountableLine> = {}): CountableLine => ({ id, movementId: null, job, customer: "Alpine", pieces: 1, location: "A-01", status: "Available", closedAt: null, ...more });

describe("a dashed House job in a stock count", () => {
  const lines = [line("l1", "TEST-CNT-1"), line("l2", "TEST-CNT-2"), line("gone", "TEST-CNT-3", { status: "Picked" })];

  it("compares codes without case, blanks, dashes, dots and slashes", () => {
    expect(codeKey(" test-cnt 1 ")).toBe("TESTCNT1");
    expect(codeKey("A.B/C–D")).toBe("ABCD");
    expect(codeKey(null)).toBe("");
  });

  it("finds the line from the code as the phone sends it, and as typed", () => {
    expect(lineOfScan(lines, "TESTCNT1", null)?.id).toBe("l1");
    expect(lineOfScan(lines, "test-cnt-2", null)?.id).toBe("l2");
    expect(lineOfScan(lines, "TESTCNT3", null)).toBeNull();
    expect(lineOfScan(lines, "", null)).toBeNull();
    expect(linesOfCode(lines, "TESTCNT1").map((l) => l.id)).toEqual(["l1"]);
  });

  it("replaces an unknown label scanned again, written with or without dashes", () => {
    const unknown = (code: string): StockCountLine => ({ code, lineId: null, movementId: null, job: "", recordedLocation: "", foundLocation: "A-01", state: "unknown", at: "", by: "" });
    expect(withScan([unknown("XY-12")], unknown("XY12"))).toHaveLength(1);
  });
});
