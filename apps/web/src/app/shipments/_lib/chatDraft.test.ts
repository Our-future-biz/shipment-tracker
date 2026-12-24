import { describe, expect, it } from "vitest";
import { leftAfterSending } from "./chatDraft";

describe("leftAfterSending", () => {
  it("clears what was sent and keeps what was typed meanwhile", () => {
    expect(leftAfterSending("Hello", "Hello")).toBe("");
    expect(leftAfterSending("Hello\nand the B/L?", "Hello")).toBe("and the B/L?");
    expect(leftAfterSending("Another thing", "Hello")).toBe("Another thing");
  });
});
