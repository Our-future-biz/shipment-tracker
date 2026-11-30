import { describe, expect, it } from "vitest";
import { replacePodCheckOffered, replacePodOffered, replacePodProblem } from "./podReplace";

describe("Replace POD", () => {
  it("is offered to a manager, on the POD only", () => {
    expect(replacePodOffered({ kind: "POD" }, true)).toBe(true);
    expect(replacePodOffered({ kind: "POD" }, false)).toBe(false);
    expect(replacePodOffered({ kind: "CMR" }, true)).toBe(false);
  });

  it("offers the check of the new file once POD received is stamped", () => {
    expect(replacePodCheckOffered({ podReceivedAt: "2026-11-20T10:00:00Z", status: "POD_RECEIVED" })).toBe(true);
    expect(replacePodCheckOffered({ podReceivedAt: null, status: "DELIVERED" })).toBe(false);
    expect(replacePodCheckOffered({ podReceivedAt: "2026-11-20T10:00:00Z", status: "CANCELLED" })).toBe(false);
  });

  it("asks for the file and a reason of 3 to 500 characters", () => {
    const ok = { file: true, fileProblem: null, reason: "Wrong page scanned", checkProblem: null };
    expect(replacePodProblem(ok)).toBeNull();
    expect(replacePodProblem({ ...ok, file: false })).toBe("Choose the corrected file");
    expect(replacePodProblem({ ...ok, fileProblem: "Only a photo or a PDF can be uploaded" })).toBe("Only a photo or a PDF can be uploaded");
    expect(replacePodProblem({ ...ok, reason: " ab " })).toBe("Say why the POD is replaced (at least 3 characters)");
    expect(replacePodProblem({ ...ok, reason: "x".repeat(501) })).toBe("Keep the reason to 500 characters");
    expect(replacePodProblem({ ...ok, checkProblem: "Say what the remarks are about" })).toBe("Say what the remarks are about");
  });
});
