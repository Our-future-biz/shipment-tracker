import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ api: {} }));
vi.mock("@/lib/auth/AuthContext", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/lib/toast", () => ({ useToast: () => ({}) }));

import { switchMeaning } from "./SwitchOverCard";

// Owl Council 2, M6: what the switch card says of each setting.
describe("what a switch setting means", () => {
  it("Live: the company works in the Warehouse", () => {
    expect(switchMeaning({ mode: "live", cutoverDay: "", switched: false })).toMatch(/^This company works in the Warehouse\./);
  });
  it("Concept with a day still to come: until then the Warehouse", () => {
    expect(switchMeaning({ mode: "concept", cutoverDay: "2026-12-07", switched: false })).toMatch(/^This company switches to Warehouse Concept on 07\.12\.2026\. Until then/);
  });
  it("Concept, the day has come: its people see the module and the positions are set here only", () => {
    expect(switchMeaning({ mode: "concept", cutoverDay: "2026-12-07", switched: true })).toMatch(/^This company works in Warehouse Concept since 07\.12\.2026:/);
    expect(switchMeaning({ mode: "concept", cutoverDay: "", switched: true })).toMatch(/^This company works in Warehouse Concept:/);
  });
});
