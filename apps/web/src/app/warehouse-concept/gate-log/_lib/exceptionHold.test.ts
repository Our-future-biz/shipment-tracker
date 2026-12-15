import { describe, expect, it } from "vitest";
import { cargoHeld, exceptionRecordedText, recordExceptionLabel } from "./exceptionHold";

// WHC-2410: an exception recorded after the cargo has left must not say "cargo on hold".
describe("exception wording and the hold", () => {
  it("holds only cargo that is neither released nor gone", () => {
    expect(cargoHeld({ impRelease: null, leftAt: null })).toBe(true);
    expect(cargoHeld({ impRelease: "2026-12-15T08:00:00.000Z", leftAt: null })).toBe(false);
    expect(cargoHeld({ impRelease: null, leftAt: "2026-12-15T09:00:00.000Z" })).toBe(false);
  });

  it("says 'on hold' only while the cargo is held", () => {
    expect(exceptionRecordedText("Damaged", true)).toBe("Damaged recorded — the cargo is on hold until it is resolved");
    expect(exceptionRecordedText("Damaged", false)).toBe("Damaged recorded");
    expect(recordExceptionLabel(true)).toBe("Record — cargo on hold");
    expect(recordExceptionLabel(false)).toBe("Record exception");
  });
});
