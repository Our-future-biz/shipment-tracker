import { describe, expect, it } from "vitest";
import { APIError, ErrCode } from "@/lib/api";
import { noAnswer } from "./issueAnswer";

describe("noAnswer", () => {
  it("is a lost connection or a reply that is not the API's, never a refusal", () => {
    expect(noAnswer(new TypeError("Failed to fetch"))).toBe(true);
    expect(noAnswer(new APIError(502, { code: ErrCode.Unknown, message: "request failed" }))).toBe(true);
    expect(noAnswer(new APIError(400, { code: ErrCode.FailedPrecondition, message: "The invoice changed" }))).toBe(false);
    expect(noAnswer(new APIError(503, { code: ErrCode.Unavailable, message: "try again" }))).toBe(false);
  });
});
