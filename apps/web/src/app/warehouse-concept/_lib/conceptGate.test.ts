import { describe, expect, it } from "vitest";
import { conceptGateState } from "./conceptGate";

const base = { loading: false, allowed: false, unknown: false, managersPage: false };

describe("Warehouse Concept's gate", () => {
  it("opens for who sees the module, and waits while the switch is read", () => {
    expect(conceptGateState({ ...base, allowed: true })).toBe("open");
    expect(conceptGateState({ ...base, loading: true })).toBe("loading");
  });

  // Review of system-26: a failed first read of /warehouse-mode bounced a switched company's people to the dashboard.
  it("a switch that could not be read is 'could not be read — Retry', never blocked", () => {
    expect(conceptGateState({ ...base, unknown: true })).toBe("unknown");
    expect(conceptGateState({ ...base, unknown: false })).toBe("blocked");
  });

  it("an answer kept from before wins over a failed refetch", () => {
    expect(conceptGateState({ ...base, allowed: true, unknown: false })).toBe("open");
  });

  it("the managers' page opens on its own for an admin or a manager, whatever the switch says", () => {
    expect(conceptGateState({ ...base, managersPage: true })).toBe("managersOnly");
    expect(conceptGateState({ ...base, managersPage: true, unknown: true })).toBe("managersOnly");
    expect(conceptGateState({ ...base, managersPage: true, loading: true })).toBe("managersOnly");
    expect(conceptGateState({ ...base, managersPage: true, allowed: true })).toBe("open");
  });
});
