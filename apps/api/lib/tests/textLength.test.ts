import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("./encoreApi.stub"));

import { assertMaxChars } from "../textLength";

describe("assertMaxChars", () => {
  it("counts characters, not bytes: 500 Czech letters are 500", () => {
    expect(() => assertMaxChars("ř".repeat(500), 500, "The reason")).not.toThrow();
    expect(() => assertMaxChars("ř".repeat(501), 500, "The reason")).toThrow("The reason is too long (at most 500 characters)");
    for (const none of [undefined, null, ""]) expect(() => assertMaxChars(none, 5, "The reason")).not.toThrow();
  });
});
