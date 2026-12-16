import { describe, expect, it } from "vitest";
import { hasAnyStamp } from "./gate";
import { parseStamp } from "./parseStamp";
import { legGateTime } from "./transportLegs";

// Group recheck, 2nd batch (4 Dec 2026).
describe("a leg's gate day is read as stored (gate day 12.04 for 04.12)", () => {
  const m = { visit: "příjem", gateIn: "2026-12-04T09:30:00.000Z", gateOut: null, transportLegs: [] } as never;

  it("falls back to the gate stamp as stored, never as shown", () => {
    expect(legGateTime({ leg: "IN", gateTime: "" }, m)).toBe("2026-12-04T09:30:00.000Z");
    expect(legGateTime({ leg: "IN", gateTime: "2026-12-05T08:00:00.000Z" }, m)).toBe("2026-12-05T08:00:00.000Z");
  });

  it("reads the stored stamp as 4 December", () => {
    expect(parseStamp(legGateTime({ leg: "IN", gateTime: "" }, m))?.format("DD.MM.YYYY")).toBe("04.12.2026");
  });

  it("reads a time already shown as DD.MM.YYYY as that day, not as month first", () => {
    expect(parseStamp("04.12.2026 10:00")?.format("YYYY-MM-DD HH:mm")).toBe("2026-12-04 10:00");
    expect(parseStamp("04.12.2026")?.format("YYYY-MM-DD")).toBe("2026-12-04");
    expect(parseStamp("")).toBeNull();
    expect(parseStamp("not a time")).toBeNull();
  });
});

describe("a position received by phone only has stamps (WC-0848)", () => {
  const none = { gateIn: null, gateOut: null, impRelease: null, expDraft: null, expReceipt: null };
  it("counts received and left, as the server's hasStamp does, so Remove asks the reason", () => {
    expect(hasAnyStamp(none)).toBe(false);
    expect(hasAnyStamp({ ...none, receivedAt: "2026-12-04T09:30:00.000Z" })).toBe(true);
    expect(hasAnyStamp({ ...none, leftAt: "2026-12-04T09:30:00.000Z" })).toBe(true);
  });
});
