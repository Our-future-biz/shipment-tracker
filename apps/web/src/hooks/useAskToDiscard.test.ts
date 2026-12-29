import { describe, expect, it } from "vitest";
import { closeStep } from "./useAskToDiscard";

describe("closing a dialog with typed text", () => {
  it("asks once before what was typed is lost, and closes on the second try", () => {
    expect(closeStep({ saving: false, unsaved: true, asked: false })).toBe("ask");
    expect(closeStep({ saving: false, unsaved: true, asked: true })).toBe("close");
  });

  it("closes at once with nothing typed", () => {
    expect(closeStep({ saving: false, unsaved: false, asked: false })).toBe("close");
  });

  it("never closes while it saves, so a refusal is still seen", () => {
    for (const unsaved of [true, false]) for (const asked of [true, false]) expect(closeStep({ saving: true, unsaved, asked })).toBe("wait");
  });
});
