import { describe, expect, it } from "vitest";
import { exceptionTold, lateTold, toTellText } from "./customerTold";

const told = (key: string, text: string) => ({ key, text, at: "2026-12-18T13:05:00.000Z", by: "Jana" });

describe("customer told", () => {
  const c = { customerToTell: [{ key: "exception:b", text: "Damage" }], customerTold: [told("late:2026-12-17", "Late, promised Thu 17.12."), told("exception:a", "Shortage")] };
  it("says it on the exception: told by whom, not yet, or nothing for one nobody asks about", () => {
    expect(exceptionTold(c, "a")).toEqual({ told: true, text: expect.stringMatching(/^Customer told 18\.12\.2026.*14:05 by Jana$/) });
    expect(exceptionTold(c, "b")).toEqual({ told: false, text: "Customer not told yet" });
    expect(exceptionTold(c, "c")).toBeNull();
  });
  it("lists what to tell, each once", () => {
    expect(toTellText([{ text: "Damage" }, { text: "Shortage" }, { text: "Damage" }])).toBe("Damage (2) · Shortage");
  });
  it("says a late delivery told on the Route card", () => {
    expect(lateTold(c)).toEqual([{ key: "late:2026-12-17", text: expect.stringMatching(/^Late, promised Thu 17\.12\. — Customer told 18\.12\./) }]);
  });
});
