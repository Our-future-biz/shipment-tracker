import { describe, expect, it, vi } from "vitest";

// The Encore runtime isn't loaded under vitest; APIError only needs to carry its code and message here.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { checkHouseBlFigures } from "../lib/houseBlFigures";

const ok = { houseBol: "HBL123", colli: 5, weightKg: 170, volumeCbm: 7.2, readAt: "2026-11-22T10:00:00.000Z" };
const refusal = (value: unknown) => {
  try {
    checkHouseBlFigures(typeof value === "string" ? value : JSON.stringify(value));
  } catch (e) {
    return e as { code?: string; message: string };
  }
  return null;
};

describe("checkHouseBlFigures", () => {
  it("accepts exactly {houseBol, colli, weightKg, volumeCbm, readAt}", () => {
    expect(refusal(ok)).toBeNull();
    expect(refusal({ ...ok, colli: 0 })).toBeNull();
  });

  it("refuses an extra key, a negative figure, an empty houseBol or a bad readAt", () => {
    for (const bad of [{ ...ok, extra: 1 }, { ...ok, weightKg: -1 }, { ...ok, houseBol: "  " }, { ...ok, readAt: "yesterday" }, "not json", [ok]]) {
      const err = refusal(bad);
      expect(err?.code).toBe("invalid_argument");
      expect(err?.message).toMatch(/^Bill Of Lading details must be/);
    }
  });

  it("accepts an empty value (clears)", () => {
    expect(refusal("")).toBeNull();
  });
});
