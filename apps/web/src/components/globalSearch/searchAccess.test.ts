import { describe, expect, it } from "vitest";
import { searchKindAllowed } from "./searchAccess";
import { SEARCH_KINDS } from "./searchTypes";

describe("which kinds the main search asks for", () => {
  it("asks for Warehouse Concept for who sees it: a superadmin, or a switched company's admins, managers and users", () => {
    expect(searchKindAllowed("warehouseConcept", "superadmin", true)).toBe(true);
    for (const role of ["admin", "manager", "user"]) {
      expect(searchKindAllowed("warehouseConcept", role, true), role).toBe(true);
      // Their company is not switched: the Concept is not theirs.
      expect(searchKindAllowed("warehouseConcept", role, false), role).toBe(false);
    }
    expect(searchKindAllowed("warehouseConcept", undefined, false)).toBe(false);
  });

  it("keeps a warehouse account out of it even in a switched company", () => {
    expect(searchKindAllowed("warehouseConcept", "warehouse", true)).toBe(false);
  });

  it("asks for every other kind for everyone - Co-Loading and loading plans among them", () => {
    for (const kind of SEARCH_KINDS.filter((k) => k !== "warehouseConcept")) {
      expect(searchKindAllowed(kind, "user"), kind).toBe(true);
      expect(searchKindAllowed(kind, "superadmin"), kind).toBe(true);
    }
  });
});
