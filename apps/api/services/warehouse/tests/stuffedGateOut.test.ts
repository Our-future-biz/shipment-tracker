import { describe, expect, it } from "vitest";
import { stuffedBlocksGateOut, type HouseCtx } from "../services/houses";

// Group run 9 Dec 2026, WC-1270: a house stuffed in an export container leaves with the container.
const house = (direction: string, stuffedAt: Date | null) => ({ container: { number: "MSCU4440004", direction }, link: { stuffedAt } }) as unknown as HouseCtx;

describe("the gate-out stamp of a stuffed house", () => {
  it("is refused for a house stuffed in an export container", () => {
    expect(stuffedBlocksGateOut(house("Loading", new Date()))).toMatch(/Stuffed in container MSCU4440004/);
  });
  it("is allowed when the house is not stuffed, in an import container, or in none", () => {
    expect(stuffedBlocksGateOut(house("Loading", null))).toBeNull();
    expect(stuffedBlocksGateOut(house("Unloading", new Date()))).toBeNull();
    expect(stuffedBlocksGateOut(null)).toBeNull();
  });
});
