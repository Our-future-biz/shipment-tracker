import { describe, expect, it } from "vitest";
import { factToKeep, noticeNotLoggedWords } from "./useShipmentTracking";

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
