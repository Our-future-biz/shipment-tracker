import { describe, expect, it } from "vitest";
import { sentAgainNote } from "./sentAgainNote";

const FAILED = { count: 1, what: ["company name and account type"], lastError: "The change could not be published" };

describe("what Send again on a company's page says", () => {
  it("calls it sent only when nothing failed again and nothing still waits", () => {
    expect(sentAgainNote({ unsent: null, stillWaiting: false })).toEqual({ tone: "success", text: "Sent again" });
    expect(sentAgainNote({ unsent: null, stillWaiting: true })).toEqual({ tone: "warning", text: "Not sent yet. It is tried again by itself within a few minutes" });
    expect(sentAgainNote({ unsent: FAILED, stillWaiting: false }).tone).toBe("error");
    expect(sentAgainNote({ unsent: FAILED, stillWaiting: true }).tone).toBe("error");
  });
});
