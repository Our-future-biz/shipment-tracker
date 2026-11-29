import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ api: {} }));
vi.mock("@/lib/auth/AuthContext", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/lib/toast", () => ({ useToast: () => ({}) }));

import { cutoverMovesLater, switchCardState, switchMeaning, switchWarning } from "./SwitchOverCard";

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

// Test Council S4-03 / S4-13 / X-Q1: the switch saved at once and warned of nothing.
describe("what a change of the switch means for the positions already here", () => {
  const positions = { open: 80, inStock: 62, expected: 18 };

  it("back to Live: the stock stays here, phones must send first, and a reason is needed", () => {
    const text = switchWarning("concept", "live", positions);
    expect(text).toMatch(/^80 positions here still hold or expect cargo \(62 in stock, 18 expected\)\. They stay here, closed to the company’s people/);
    expect(text).toMatch(/Have every phone send what it still holds first/);
    expect(text).toMatch(/A reason is needed\.$/);
    // With no stock the phones still matter.
    expect(switchWarning("concept", "live", { open: 0, inStock: 0, expected: 0 })).toMatch(/^Have every phone send/);
  });

  it("to Concept with positions here already: each fences its job from the day, so prototype ones are removed first", () => {
    const text = switchWarning("live", "concept", { open: 1, inStock: 1, expected: 0 });
    expect(text).toMatch(/^1 position here still holds or expects cargo \(1 in stock, 0 expected\)\./);
    expect(text).toMatch(/remove the ones that were only tried here first/);
    // Review B-M1: the promise said "carried into them" for every position; it is true as written now.
    expect(text).toMatch(/carried into the ones nobody has worked here; one already worked here takes only a release made later than its last stamp\.$/);
  });

  it("says nothing when nothing is here, or only the cut-over day moves", () => {
    expect(switchWarning("live", "concept", { open: 0, inStock: 0, expected: 0 })).toBe("");
    expect(switchWarning("concept", "concept", positions)).toBe("");
    expect(switchWarning("live", "live", positions)).toBe("");
  });
});

// Review of fix step 4: a cut-over day moved into the future closed the module like "back to Live", asking nothing.
describe("a cut-over day moved to a day still to come", () => {
  it("is told apart from every other save", () => {
    expect(cutoverMovesLater({ switched: true }, "concept", "2026-12-10", "2026-12-01")).toBe(true);
    expect(cutoverMovesLater({ switched: true }, "concept", "2026-12-01", "2026-12-01")).toBe(false);
    expect(cutoverMovesLater({ switched: true }, "concept", "", "2026-12-01")).toBe(false);
    expect(cutoverMovesLater({ switched: false }, "concept", "2026-12-10", "2026-12-01")).toBe(false);
    expect(cutoverMovesLater({ switched: true }, "live", "2026-12-10", "2026-12-01")).toBe(false);
  });
});

// Review of system-26: a switch that could not be read showed no card at all.
describe("how the switch card shows", () => {
  it("waits while the switch loads, and shows it once read (also through a failed refetch)", () => {
    expect(switchCardState({ isLoading: true, isError: false, hasSwitch: false })).toBe("loading");
    expect(switchCardState({ isLoading: false, isError: false, hasSwitch: true })).toBe("ready");
    expect(switchCardState({ isLoading: false, isError: true, hasSwitch: true })).toBe("ready");
  });
  it("says it could not be read, with Retry, when no answer is kept", () => {
    expect(switchCardState({ isLoading: false, isError: true, hasSwitch: false })).toBe("error");
  });
});
