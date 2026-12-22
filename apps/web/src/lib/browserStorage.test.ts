import { afterEach, describe, expect, it, vi } from "vitest";
import { startsFolded } from "@/hooks/useSidebarState";
import { readStored, writeStored } from "./browserStorage";

afterEach(() => vi.unstubAllGlobals());

describe("the browser's storage", () => {
  it("reads and writes a value", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) });
    expect(readStored("menu")).toBeNull();
    writeStored("menu", "true");
    expect(readStored("menu")).toBe("true");
  });

  it("does not throw when the site's data is blocked: reaching for localStorage itself throws (SA30-0403)", () => {
    const own = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: () => {
        throw new DOMException("Access is denied for this document.", "SecurityError");
      },
    });
    try {
      expect(readStored("menu")).toBeNull();
      expect(() => writeStored("menu", "true")).not.toThrow();
    } finally {
      if (own) Object.defineProperty(globalThis, "localStorage", own);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
});

describe("how the side menu starts", () => {
  it("is folded in a narrow window, whatever was chosen in a wide one", () => {
    expect(startsFolded(true, false)).toBe(true);
    expect(startsFolded(true, true)).toBe(true);
  });
  it("is as it was left in a wide window", () => {
    expect(startsFolded(false, false)).toBe(false);
    expect(startsFolded(false, true)).toBe(true);
  });
});
