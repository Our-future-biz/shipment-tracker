import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import type { MasterJobTrackedBox } from "../interfaces/interfaces";
import { masterJobReading, readOrderRefusal, writeOrder, type ReadMasterJob } from "../lib/masterJobReading";

const TODAY = "2026-12-30";
const mj: ReadMasterJob = { vessel: "MSC ANNA", voyage: "445W", pol: "Shanghai", estimatedDeparture: "2026-12-01", estimatedArrival: "2026-12-20", actualDeparture: null, actualArrival: null, freightMode: "Sea Freight", tradeDirection: "Import" };
const box = (containerNumber: string, days: Record<string, string> = {}, over: object = {}) =>
  ({
    containerNumber,
    shipments: [{ id: "a", jobNumber: "CZ1" }],
    mayRecord: true,
    milestones: ["discharged", "terminal_out", "hub_arrived", "empty_returned"].map((kind) => ({ kind, label: kind, day: days[kind] ?? "", by: "", differs: [] })),
    freeTime: { freeTimeDays: null, freeTimeFrom: "discharge", lastFreeDayStated: "" },
    freeTimeDiffers: [],
    ...over,
  }) as unknown as MasterJobTrackedBox;
const [B1, B2] = ["MSKU1234565", "TCLU1234568"];
const read = (extracted: Record<string, string>, over: Partial<ReadMasterJob> = {}, boxes = [box(B1), box(B2)], more: object = {}) =>
  masterJobReading(extracted, { ...mj, ...over }, { import: true, refusal: "", refusalForAll: "", boxes, houses: [{ id: "a", kept: new Set(), containers: [B1, B2] }], ...more }, TODAY);

describe("a carrier's notice for a whole master job", () => {
  it("says nothing of what the master job has already", () => {
    expect(read({ Vessel: "msc anna", Voyage: "445W", "New ETA": "2026-12-20", "New ETD": "2026-12-01" }).items).toEqual([]);
  });

  it("offers the vessel and the dates with what they replace; another vessel without a voyage clears the old one", () => {
    const { items } = read({ Vessel: "MSC BELLA", "New ETA": "2027-01-06" });
    expect(items.map((i) => [i.group, i.day, i.text, i.replaces, i.ticked])).toEqual([
      ["vessel", "", '["MSC BELLA",""]', "MSC ANNA 445W", true],
      ["date", "2027-01-06", "", "2026-12-20", true],
    ]);
    // Once it left, neither the vessel nor the ETD is news.
    expect(read({ Vessel: "MSC BELLA", "New ETD": "2027-01-06" }, { actualDeparture: "2026-12-01" }).items).toEqual([]);
  });

  it("never ticks a real date by itself, and refuses one still to come", () => {
    const [atd] = read({ ATD: "2026-12-02" }).items;
    expect(atd).toMatchObject({ group: "actual", kind: "actualDeparture", ticked: false, refusal: "" });
    expect(read({ ATD: "2027-02-02" }).items[0]!.refusal).not.toBe("");
  });

  it("gives a day to the containers the notice names, to all when it names none", () => {
    const milestones = (extracted: Record<string, string>) => read(extracted).items.filter((i) => i.group === "milestone").map((i) => [i.kind, i.containers]);
    expect(milestones({ Discharged: "2026-12-21" })).toEqual([["discharged", [B1, B2]]]);
    expect(milestones({ Discharged: "2026-12-21", "Container Numbers": B2! })).toEqual([["discharged", [B2]]]);
  });

  // Checked on 30 Dec 2026: one container's customs hold went onto every shipment, already ticked.
  it("gives what happened to some of the containers to the shipments in those only", () => {
    const houses = [{ id: "a", kept: new Set<string>(), containers: [B1!] }, { id: "ab", kept: new Set<string>(), containers: [B1!, B2!] }, { id: "b", kept: new Set<string>(), containers: [B2!] }];
    const about = (numbers: string) =>
      read({ "Customs Hold": "X-ray", "Loaded On Board": "2026-12-02", "Available From": "2026-12-28", "Container Numbers": numbers }, {}, undefined, { houses }).items.map((i) => [i.kind, i.containers, i.events.map((e) => [e.containerNumber, e.shipmentIds])]);
    const some = [B1, [["", ["a"]], [B1, ["ab"]]]] as const;
    expect(about(B1!)).toEqual(["loaded", "hold", "note"].map((kind) => [kind, [some[0]], some[1]]));
    // All of them named, or none, it is the whole master job's.
    for (const numbers of [`${B1}, ${B2}`, ""]) expect(about(numbers), numbers).toEqual(["loaded", "hold", "note"].map((kind) => [kind, [], [["", ["a", "ab", "b"]]]]));
  });

  it("ticks nothing of another master job's notice, and nothing the person may not record", () => {
    const other = read({ "Container Numbers": "TGHU7654329", "New ETA": "2027-01-06" });
    expect([other.otherMasterJob, other.items.map((i) => i.ticked)]).toEqual([true, [false]]);
    const barred = read({ Discharged: "2026-12-21" }, {}, [box(B1!, {}, { mayRecord: false })], { refusal: "Only the user in Handled By" });
    expect(barred.items).toMatchObject([{ refusal: "Only the user in Handled By", ticked: false }]);
  });

  it("offers what goes onto every shipment, with the reason, to who may not change them all", () => {
    const { items } = read({ Vessel: "MSC BELLA", "New ETA": "2027-01-06", ATD: "2026-12-02", "Customs Hold": "X-ray", Discharged: "2026-12-21" }, {}, undefined, { refusalForAll: "Only a manager" });
    expect(items.map((i) => [i.group, i.refusal, i.ticked])).toEqual([["vessel", "Only a manager", false], ["date", "Only a manager", false], ["actual", "Only a manager", false], ["milestone", "", true], ["event", "Only a manager", false]]);
  });

  it("refuses days out of their order, and a delivery, which each shipment has of its own", () => {
    expect(read({ Discharged: "2026-12-25", "Gate Out": "2026-12-22" }).items.every((i) => i.refusal && !i.ticked)).toBe(true);
    expect(read({ Delivered: "2026-12-28" }).items).toMatchObject([{ group: "notKept", ticked: false }]);
  });
});

describe("writing several milestones one after another", () => {
  const m = (kind: string, day: string, replaces = "") => ({ group: "milestone" as const, kind, day, replaces, containers: [B1!] });

  it("moves a later day last to first, new ones in the order they happen", () => {
    expect(writeOrder([m("terminal_out", "2026-12-22"), m("discharged", "2026-12-21")]).map((i) => i.kind)).toEqual(["discharged", "terminal_out"]);
    expect(writeOrder([m("discharged", "2026-12-24", "2026-12-20"), m("terminal_out", "2026-12-26", "2026-12-22")]).map((i) => i.kind)).toEqual(["terminal_out", "discharged"]);
  });

  it("counts the days a container has where the notice brings none", () => {
    const boxes = [box(B1!, { terminal_out: "2026-12-22" })];
    expect(readOrderRefusal([m("discharged", "2026-12-24")], boxes, mj)).not.toBe("");
    expect(readOrderRefusal([m("discharged", "2026-12-21")], boxes, mj)).toBe("");
  });
});
