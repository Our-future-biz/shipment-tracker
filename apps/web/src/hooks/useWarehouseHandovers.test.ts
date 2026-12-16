import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ api: {} }));
vi.mock("@/lib/auth/AuthContext", () => ({ useAuth: () => ({ user: null }) }));

import { asksHandovers } from "./useWarehouseHandovers";
import { handoversForMeKey } from "./warehouseKeys";

// The bell's failed hand-overs (Owl Council 2, T10): the endpoint is managers-only.
describe("who the bell asks about failed hand-overs", () => {
  it("asks for superadmins, admins and managers", () => {
    for (const role of ["superadmin", "admin", "manager"]) expect(asksHandovers({ role }), role).toBe(true);
  });
  it("asks nobody else", () => {
    expect(asksHandovers({ role: "user" })).toBe(false);
    expect(asksHandovers({ role: "warehouse" })).toBe(false);
    expect(asksHandovers(null)).toBe(false);
  });
  it("reads under the key a hand-over sent again refreshes", () => {
    expect(handoversForMeKey).toEqual(["warehouse-concept-handovers-for-me"]);
  });
});
