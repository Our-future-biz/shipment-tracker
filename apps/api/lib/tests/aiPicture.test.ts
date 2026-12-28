import { describe, expect, it } from "vitest";
import { AI_PICTURE_TOO_LARGE, MAX_AI_PICTURE_BYTES } from "../aiPicture";

describe("the largest picture the AI is sent", () => {
  it("stays under the Claude API's 10 MB a picture once it is written as base64", () => {
    const base64 = Buffer.alloc(MAX_AI_PICTURE_BYTES).toString("base64");
    expect(base64.length).toBeLessThan(10_000_000);
    expect(MAX_AI_PICTURE_BYTES).toBe(7 * 1024 * 1024);
    expect(AI_PICTURE_TOO_LARGE).toContain("larger than 7 MB");
  });
});
