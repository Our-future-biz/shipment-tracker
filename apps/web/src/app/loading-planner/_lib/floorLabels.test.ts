import { describe, expect, it } from "vitest";
import { floorLabels, type LabelPiece } from "./floorLabels";

const piece = (x: number, y: number, length: number, width: number, text = "1"): LabelPiece => ({ x, y, length, width, text });

describe("floorLabels", () => {
  it("puts a number in the middle of its piece, as large as the piece allows", () => {
    expect(floorLabels([piece(0, 0, 1200, 800)], 2352, 145, [])).toEqual([{ x: 600, y: 400, size: 360, over: false }]);
  });

  it("moves a number off a mark that would cover it, and keeps it on its piece", () => {
    const [label] = floorLabels([piece(0, 0, 6000, 2352)], 2352, 145, [{ x: 3000, y: 1176, r: 141 }]);
    expect(Math.hypot(label!.x - 3000, label!.y - 1176)).toBeGreaterThan(141);
    expect(label!.x).toBeGreaterThan(0);
    expect(label!.x).toBeLessThan(6000);
  });

  it("draws the number of a thin piece large enough to read", () => {
    expect(floorLabels([piece(0, 0, 5000, 50, "3")], 2352, 145, [])).toEqual([{ x: 2500, y: 25, size: 145, over: true }]);
  });

  it("keeps the enlarged numbers of thin pieces side by side apart", () => {
    const labels = floorLabels(Array.from({ length: 5 }, (_, i) => piece(0, i * 50, 5000, 50, String(i + 1))), 2352, 145, []);
    const large = labels.filter((l) => l.over);
    expect(large.length).toBeGreaterThan(2);
    for (const a of large) for (const b of large) if (a !== b) expect(Math.abs(a.x - b.x) >= 0.62 * 145 || Math.abs(a.y - b.y) >= 145).toBe(true);
  });
});
