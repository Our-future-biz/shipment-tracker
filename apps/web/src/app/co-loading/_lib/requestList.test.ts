import { describe, expect, it } from "vitest";
import { REFUSE_REASON_MAX, REFUSE_REASONS } from "./refuseReasons";
import { counted, matching, ticksAfterAll } from "./requestList";

const rows = [
  { id: "1", job: "CZLCL00000107", shipper: "Škoda Díly", note: null },
  { id: "2", job: "CZLCL00000108", shipper: "Shanghai Toys", note: "late" },
];
const words = (r: (typeof rows)[number]) => [r.job, r.shipper, r.note];

describe("a list of what the agent asks for", () => {
  it("finds a row by any of its words, whatever the order, the case and the accents", () => {
    expect(matching(rows, "skoda 107", words)).toEqual([rows[0]]);
    expect(matching(rows, "TOYS czlcl", words)).toEqual([rows[1]]);
    expect(matching(rows, "toys 107", words)).toEqual([]);
    expect(matching(rows, "   ", words)).toBe(rows);
  });

  it("ticks and unticks what is shown, and leaves the tick of what the search hides", () => {
    expect(ticksAfterAll(["9", "1"], rows, true)).toEqual(["9", "1", "2"]);
    expect(ticksAfterAll(["9", "1"], rows, false)).toEqual(["9"]);
    const many = Array.from({ length: 201 }, (_, i) => ({ id: String(i) }));
    expect(ticksAfterAll([], many, true)).toHaveLength(200);
  });

  it("counts in words", () => {
    expect([counted(1, ["booking", "bookings"]), counted(5, ["booking", "bookings"])]).toEqual(["booking", "5 bookings"]);
  });

  it("offers usual reasons that fit the field the server takes", () => {
    for (const reasons of Object.values(REFUSE_REASONS)) {
      expect(reasons.length).toBeGreaterThan(1);
      expect(reasons.every((r) => r.endsWith(".") && r.length <= REFUSE_REASON_MAX)).toBe(true);
    }
  });
});
