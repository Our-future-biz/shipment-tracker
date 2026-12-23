import { describe, expect, it } from "vitest";
import { factToKeep } from "./useShipmentTracking";

describe("factToKeep", () => {
  it("sends the day the person was shown a fact replaces, and nothing of the preview alone", () => {
    const fact = { kind: "eta_changed", label: "ETA changed", occurredOn: "2027-04-20", place: "", vessel: "", note: "", containerNumber: "", effect: "apply", sets: "ETA", replaces: "2027-04-12", alreadyKept: false, refusal: "" } as const;
    expect(factToKeep(fact)).toEqual({ kind: "eta_changed", occurredOn: "2027-04-20", place: "", vessel: "", note: "", containerNumber: "", replaces: "2027-04-12" });
  });
});
