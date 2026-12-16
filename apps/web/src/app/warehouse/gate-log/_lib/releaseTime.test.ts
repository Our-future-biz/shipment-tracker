import { describe, expect, it } from "vitest";
import { releaseStampedAt, releaseTimeProblem } from "./releaseTime";

// Owl Council 2, W11: the web's copy of the server's rule (api releaseTime.test.ts holds the same cases).

const STAMP = "2026-11-26T07:30:00.000Z";

describe("the real time of a WH release", () => {
  it("is earlier than the stamp, by 24 hours at most", () => {
    const at = (wanted: string | null) => releaseTimeProblem({ stampedAt: STAMP, released: STAMP, wanted });
    expect(at("2026-11-25T16:10:00.000Z")).toBe("");
    expect(at("2026-11-25T07:30:00.000Z")).toBe("");
    expect(at("2026-11-25T07:29:00.000Z")).toMatch(/At most 24 hours/);
    expect(at(STAMP)).toMatch(/earlier than the stamp/);
    expect(at("2026-11-26T09:00:00.000Z")).toMatch(/earlier than the stamp/);
    expect(at(null)).toMatch(/Give the time/);
    expect(at("not a time")).toMatch(/Give the time/);
    expect(releaseTimeProblem({ stampedAt: null, released: null, wanted: STAMP })).toMatch(/not released/);
  });

  it("counts the 24 hours from the stamp itself, also after a first correction", () => {
    const corrected = "2026-11-25T16:10:00.000Z";
    const m = { impRelease: corrected, events: [{ kind: "gateIn", at: "2026-11-25T15:00:00.000Z" }, { kind: "impRelease", at: STAMP }, { kind: "releaseTimeSet", at: "2026-11-26T08:00:00.000Z" }] };
    expect(releaseStampedAt(m)).toBe(STAMP);
    expect(releaseTimeProblem({ stampedAt: STAMP, released: corrected, wanted: corrected })).toMatch(/already/);
    expect(releaseTimeProblem({ stampedAt: STAMP, released: corrected, wanted: "2026-11-24T16:10:00.000Z" })).toMatch(/At most 24 hours/);
    expect(releaseStampedAt({ impRelease: STAMP, events: [] })).toBe(STAMP);
  });
});
