import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ api: {}, apiErrorMessage: () => "" }));

import { cappedShipmentsNote } from "./useCustomerShipments";

describe("a number counted over a cut list of shipments", () => {
  it("says it covers only the newest of them, and nothing when all are loaded", () => {
    expect(cappedShipmentsNote(1000, 1234)).toBe("of the newest 1,000 of 1,234 shipments");
    expect(cappedShipmentsNote(12, 12)).toBeNull();
    expect(cappedShipmentsNote(0, 0)).toBeNull();
  });
});
