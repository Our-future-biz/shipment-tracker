import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { readItemWords, ticksLeft } from "./readNotice";

const item = (over: Partial<interfaces.MasterJobReadItem>): interfaces.MasterJobReadItem => ({ key: "k", group: "date", kind: "estimatedArrival", label: "ETA", day: "2027-01-06", containers: [], text: "", note: "", replaces: "", ticked: true, refusal: "", ...over });

describe("what stands beside a thing read in a notice", () => {
  it("says what it is about, what it replaces and where it goes", () => {
    expect(readItemWords(item({ replaces: "2027-01-02" }))).toEqual(["Replaces 02.01.2027", "On the master job and all its shipments"]);
    expect(readItemWords(item({ group: "vessel", note: "MSC BELLA 446W", replaces: "MSC ANNA 445W" }))).toEqual(["MSC BELLA 446W", "Replaces MSC ANNA 445W", "On the master job and all its shipments"]);
    expect(readItemWords(item({ group: "milestone", containers: ["A", "B"] }))).toEqual(["A, B", "On the shipments in the container"]);
  });

  it("says no place for one that can't be kept", () => {
    expect(readItemWords(item({ group: "notKept", refusal: "Record it on the shipment" }))).toEqual([]);
  });
});

// Checked on 30 Dec 2026: a refused Keep ticked again what the person had unticked.
describe("the ticks after a refused Keep", () => {
  it("are the person's own, of what is still there as it was", () => {
    const items = [item({ key: "eta" }), item({ key: "unticked" }), item({ key: "changed since" }), item({ key: "barred", refusal: "Not yours" })];
    expect([...ticksLeft(new Set(["eta", "gone", "barred"]), items)]).toEqual(["eta"]);
  });
});
