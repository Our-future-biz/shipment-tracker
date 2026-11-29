import { afterEach, describe, expect, it, vi } from "vitest";
import { readFloorKeyboard, saveFloorKeyboard } from "./useFloorKeyboard";

// The floor's Keyboard setting, shared by the scan box at home and the stock count's label box
// (review of system-26, finding 9: the count ignored it and always showed the on-screen keyboard).
describe("the floor's Keyboard setting", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is kept on the phone and read back", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
    expect(readFloorKeyboard()).toBe(false);
    saveFloorKeyboard(true);
    expect(kept.get("warehouse-floor:keyboard")).toBe("1");
    expect(readFloorKeyboard()).toBe(true);
    saveFloorKeyboard(false);
    expect(readFloorKeyboard()).toBe(false);
  });

  it("stays off, and nothing breaks, on a phone without storage", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(readFloorKeyboard()).toBe(false);
    expect(() => saveFloorKeyboard(true)).not.toThrow();
  });
});
