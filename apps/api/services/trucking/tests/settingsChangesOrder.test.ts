import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { cleanSettings, DEFAULT_SETTINGS, readSettings, settingsChanges } from "../lib/settingsRules";
import type { TruckingSettingsInput } from "../interfaces/interfaces";

const clone = (): TruckingSettingsInput => JSON.parse(JSON.stringify(DEFAULT_SETTINGS));

/** Every object's keys in Postgres jsonb order (shorter keys first, then by bytes), as a stored row comes back. */
const jsonbOrder = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(jsonbOrder)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.keys(v)
            .sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))
            .map((k) => [k, jsonbOrder((v as Record<string, unknown>)[k])]),
        )
      : v;

// TRC-2540: saving the stored settings unchanged raised the version, "Last changed" and an event.
describe("settings changes", () => {
  it("finds none when the same settings come back with their keys in another order", () => {
    const stored = jsonbOrder(clone()) as TruckingSettingsInput;
    expect(JSON.stringify(stored)).not.toBe(JSON.stringify(clone()));
    expect(settingsChanges(readSettings(stored), cleanSettings(clone()))).toEqual({});
  });

  it("still finds a changed value, and a reordered list", () => {
    const stored = jsonbOrder(clone()) as TruckingSettingsInput;
    const next = clone();
    next.factors.kgPerCbm = 300;
    expect(Object.keys(settingsChanges(stored, next))).toEqual(["factors"]);
    const reordered = clone();
    reordered.vehicleTypes = [...reordered.vehicleTypes].reverse();
    expect(Object.keys(settingsChanges(stored, reordered))).toEqual(reordered.vehicleTypes.length > 1 ? ["vehicleTypes"] : []);
  });
});
