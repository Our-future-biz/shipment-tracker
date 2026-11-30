import { describe, expect, it } from "vitest";
import { visitOfHandling } from "./direction";
import { nextWalkInRef, walkInDirection, walkInNote, walkInRefPrefix } from "./walkIn";

// Owner decision D4 (30 Nov 2026): a walk-in is asked In or Out, its handling and gate visit agree,
// its plate is kept, and it gets a ref of its own that Code 128 B prints.

describe("a walk-in's direction", () => {
  it("a truck that brings cargo is inbound, one that collects is outbound — handling and visit agree", () => {
    expect(walkInDirection("In")).toEqual({ handling: "Export", visit: "příjem" });
    expect(walkInDirection("Out")).toEqual({ handling: "Import", visit: "výdej" });
    for (const d of ["In", "Out"] as const) expect(walkInDirection(d).visit).toBe(visitOfHandling(walkInDirection(d).handling));
  });
});

describe("a walk-in's ref", () => {
  it("is WALKIN- and the Prague day", () => {
    expect(walkInRefPrefix(new Date("2026-11-30T10:00:00Z"))).toBe("WALKIN-261130-");
    // 23:30 UTC on 30 Nov is already 1 Dec in Prague.
    expect(walkInRefPrefix(new Date("2026-11-30T23:30:00Z"))).toBe("WALKIN-261201-");
  });

  it("counts up from 001 within the day, past archived refs too, and ignores other refs", () => {
    const p = "WALKIN-261130-";
    expect(nextWalkInRef(p, [])).toBe("WALKIN-261130-001");
    expect(nextWalkInRef(p, ["WALKIN-261130-001", "WALKIN-261130-007", "WALKIN-261129-042", "— walk-in", "WCZ2026000123"])).toBe("WALKIN-261130-008");
    expect(nextWalkInRef(p, ["WALKIN-261130-999"])).toBe("WALKIN-261130-1000");
    expect(nextWalkInRef(p, ["WALKIN-261130-00X"])).toBe("WALKIN-261130-001");
  });

  it("is plain printable ASCII", () => {
    expect(nextWalkInRef("WALKIN-261130-", [])).toMatch(/^[\x20-\x7e]+$/);
  });
});

describe("a walk-in's note", () => {
  it("keeps what was scanned or typed, and the clerk's words", () => {
    expect(walkInNote("1AB 2345", "")).toBe("Scanned / typed at the gate: 1AB 2345");
    expect(walkInNote("1AB 2345", "driver has no papers")).toBe("Scanned / typed at the gate: 1AB 2345\ndriver has no papers");
    expect(walkInNote("", "")).toBe("");
  });
});
