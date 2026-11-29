import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ api: {} }));
vi.mock("@/lib/auth/AuthContext", () => ({ useAuth: () => ({ user: null }) }));

import { asksHandovers } from "./useWarehouseHandovers";
import { handoversForMeKey } from "./warehouseKeys";

// The bell's failed hand-overs (Owl Council 2, T10): the endpoint is managers-only.
describe("who the bell asks about failed hand-overs", () => {
  it("asks for a superadmin always, and for a switched company's admins and managers", () => {
    expect(asksHandovers({ role: "superadmin" }, false)).toBe(true);
    expect(asksHandovers({ role: "admin" }, true)).toBe(true);
    expect(asksHandovers({ role: "manager" }, true)).toBe(true);
  });
  it("asks nobody else", () => {
    expect(asksHandovers({ role: "admin" }, false)).toBe(false);
    expect(asksHandovers({ role: "user" }, true)).toBe(false);
    expect(asksHandovers({ role: "warehouse" }, true)).toBe(false);
    expect(asksHandovers(null, true)).toBe(false);
  });
  it("reads under the key a hand-over sent again refreshes", () => {
    expect(handoversForMeKey).toEqual(["warehouse-concept-handovers-for-me"]);
  });
});
