import { describe, expect, it } from "vitest";
import { MAX_FILE_BYTES, tooLargeToSend } from "./files";

describe("a file larger than the server's requests", () => {
  it("is refused with its size before it is sent, and the largest one goes", () => {
    expect(tooLargeToSend({ size: MAX_FILE_BYTES })).toBe("");
    expect(tooLargeToSend({ size: MAX_FILE_BYTES + 1 })).toContain("the largest that can be sent is 37");
    // As base64 in a request, the largest still ends under the documents' bodyLimit of 50 MB.
    expect(Math.ceil(MAX_FILE_BYTES / 3) * 4).toBeLessThan(50 * 1024 * 1024);
  });
});
