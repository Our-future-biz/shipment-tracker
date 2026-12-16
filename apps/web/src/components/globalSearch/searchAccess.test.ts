import { describe, expect, it } from "vitest";
import { searchKindAllowed } from "./searchAccess";
import { SEARCH_KINDS } from "./searchTypes";

describe("which kinds the main search asks for", () => {
  it("searches the warehouse group for every office role, never for the floor account", () => {
    for (const role of ["superadmin", "admin", "manager", "user"]) expect(searchKindAllowed("warehouse", role), role).toBe(true);
    expect(searchKindAllowed("warehouse", "warehouse")).toBe(false);
    expect(searchKindAllowed("warehouse", undefined)).toBe(false);
  });

  it("asks for every other kind for everyone - Co-Loading and loading plans among them", () => {
    for (const kind of SEARCH_KINDS.filter((k) => k !== "warehouse")) {
      expect(searchKindAllowed(kind, "user"), kind).toBe(true);
      expect(searchKindAllowed(kind, "superadmin"), kind).toBe(true);
    }
  });

  it("asks the warehouse search once (Warehouse's own) and never the plain one", () => {
    expect(SEARCH_KINDS.filter((k) => k.toLowerCase().includes("warehouse"))).toEqual(["warehouse"]);
  });
});
