import { describe, expect, it } from "vitest";
import { customsDeadlineAt, customsDeadlineWarning, customsOverdue } from "./customsDeadline";

const NOW = new Date("2026-12-24T09:00:00Z"); // 10:00 in Prague

describe("customsDeadlineAt", () => {
  it("reads a Prague wall time, and unreadable old text as none instead of failing the page (CU30 N39)", () => {
    expect(customsDeadlineAt("2026-12-24 10:00")?.toDate()).toEqual(NOW);
    for (const text of ["zítra 10h", "28.12.2026", "", null, undefined]) expect(customsDeadlineAt(text)).toBeNull();
  });
});

describe("customsOverdue", () => {
  const job = { customsPriority: "Urgent", customsStatus: "Paperwork Verified", customsDeadline: "2026-12-24 09:59", status: "Arrived [IMP]" };
  it("is an Urgent shipment past its deadline, not released and not cancelled (CU30 #68)", () => {
    expect(customsOverdue(job, NOW)).toBe(true);
    expect(customsOverdue({ ...job, status: "Cancelled Shipment" }, NOW)).toBe(false);
    expect(customsOverdue({ ...job, customsStatus: "Customs Cleared/Released" }, NOW)).toBe(false);
    expect(customsOverdue({ ...job, customsPriority: "Standard" }, NOW)).toBe(false);
    expect(customsOverdue({ ...job, customsDeadline: "2026-12-24 10:01" }, NOW)).toBe(false);
    expect(customsOverdue({ ...job, customsDeadline: "zítra 10h" }, NOW)).toBe(false);
  });
});

describe("customsDeadlineWarning (CU30 #9)", () => {
  it("warns of a deadline in the past and of a mistyped year, and of nothing else", () => {
    expect(customsDeadlineWarning("2026-12-24 09:00", NOW)).toContain("already passed");
    expect(customsDeadlineWarning("2062-12-28 10:00", NOW)).toContain("check the year");
    expect(customsDeadlineWarning("2026-12-28 10:00", NOW)).toBe("");
    expect(customsDeadlineWarning("", NOW)).toBe("");
  });
});
