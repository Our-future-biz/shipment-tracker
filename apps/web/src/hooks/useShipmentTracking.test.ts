import { describe, expect, it } from "vitest";
import { APIError, ErrCode } from "@/lib/api";
import { alreadyToldOf, factToKeep, noticeNotLoggedWords } from "./useShipmentTracking";

describe("a customer told the same already (system-31 no. 192)", () => {
  it("gives the notice the recording was refused for, and none for another refusal", () => {
    const refusal = (code: ErrCode, details?: unknown) => new APIError(409, { code, message: "x", details } as never);
    expect(alreadyToldOf(refusal(ErrCode.Aborted, { alreadyTold: { id: "n1" } }))).toBe("n1");
    expect(alreadyToldOf(refusal(ErrCode.Aborted))).toBeNull();
    expect(alreadyToldOf(refusal(ErrCode.FailedPrecondition, { alreadyTold: { id: "n1" } }))).toBeNull();
    expect(alreadyToldOf(new Error("offline"))).toBeNull();
  });
});

describe("a customer told whose Communication log did not answer (Co-Loading fault 39)", () => {
  it("is said with the job, and nothing is said when the log got it", () => {
    expect(noticeNotLoggedWords("CZ42")).toBe("CZ42: recorded as told, but not written to the customer's Communication log. Write it there yourself.");
    expect(noticeNotLoggedWords(undefined)).toBeNull();
  });
});

describe("factToKeep", () => {
  it("sends the day the person was shown a fact replaces, and nothing of the preview alone", () => {
    const fact = { kind: "eta_changed", label: "ETA changed", occurredOn: "2027-04-20", place: "", vessel: "", note: "", containerNumber: "", effect: "apply", sets: "ETA", replaces: "2027-04-12", alreadyKept: false, refusal: "" } as const;
    expect(factToKeep(fact)).toEqual({ kind: "eta_changed", occurredOn: "2027-04-20", place: "", vessel: "", note: "", containerNumber: "", replaces: "2027-04-12" });
  });
});
