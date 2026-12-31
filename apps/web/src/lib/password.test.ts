import { describe, expect, it } from "vitest";
import { newPasswordProblem } from "./password";

describe("a new password", () => {
  it("is long enough, not the e-mail, and typed the same twice", () => {
    expect(newPasswordProblem("short", "short", "a@b.example")).toMatch(/at least 12/);
    expect(newPasswordProblem("Agent@agency.example", "Agent@agency.example", "agent@agency.example")).toMatch(/e-mail address/);
    expect(newPasswordProblem("one long test phrase", "one long test phrasE", "a@b.example")).toMatch(/not the same/);
    expect(newPasswordProblem("one long test phrase", "one long test phrase", "a@b.example")).toBeNull();
  });
});
