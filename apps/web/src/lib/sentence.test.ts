import { describe, expect, it } from "vitest";
import { sentence } from "./sentence";

describe("sentence", () => {
  it("ends the server's message with one full stop, also when it has its own (SA30-5449)", () => {
    const refusal = "QCZ1-R1 - The margin of 1,000 CZK (11.1 %) is below the Sea LCL floor of 15 % / 1,000 CZK.";
    expect(sentence(refusal)).toBe(refusal);
    expect(sentence("quote QCZ1 not found")).toBe("quote QCZ1 not found.");
  });
});
