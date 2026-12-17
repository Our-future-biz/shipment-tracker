import { describe, expect, it } from "vitest";
import type { GateMovement } from "@/hooks/useGateLog";
import { releaseState } from "./ReleaseGatesPanel";

// WHC-2410: export cargo gone in its container with an open exception still read "On hold — resolve to release".
const m = (over: Partial<GateMovement>) =>
  ({ impRelease: null, leftAt: null, status: "Received", openExceptions: 1, overridden: false, armed: false, releaseGates: [], ...over }) as unknown as GateMovement;

describe("the release status in words", () => {
  it("is on hold while the cargo is here with an open exception", () => {
    expect(releaseState(m({})).label).toBe("On hold");
  });

  it("is Left once the cargo has left in its container, whatever is still open", () => {
    const s = releaseState(m({ leftAt: "2026-12-15T09:00:00.000Z" }));
    expect(s).toMatchObject({ tone: "g", label: "Left" });
    expect(s.detail).toMatch(/^Left in its container /);
  });
});
