import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { beforeVoyage, differsWords, recordable, replacedDays, replacedFreeTimes, vgmWords, warehouseWarnings, warehouseWords } from "./trackedBox";

const w = (over: Partial<interfaces.MasterJobWarehouseBox> = {}): interfaces.MasterJobWarehouseBox => ({
  id: "w1", number: "MSKU1234565", kind: "import", status: "Arrived", gateInAt: "2026-12-20T08:00:00Z", gateOutAt: null, houses: 4, housesDone: 3, vgmSentAt: null, vgmDiffers: false, sealOnPapers: "", sealArrived: "", ...over,
});

describe("where the container stands in the warehouse", () => {
  it("is said with its day or its count", () => {
    expect(warehouseWords(w())).toBe("In the yard since 20.12.2026");
    expect(warehouseWords(w({ status: "Stripping" }))).toBe("Stripping 3 of 4");
    expect(warehouseWords(w({ status: "Expected", gateInAt: null }))).toBe("Expected");
    // Prague's day, not UTC's.
    expect(warehouseWords(w({ status: "Gone out", gateOutAt: "2026-12-21T23:30:00Z" }))).toBe("Gone out 22.12.2026");
  });

  it("warns of another seal, a VGM not sent for a closed box, and a weight changed since", () => {
    expect(warehouseWarnings(w())).toEqual([]);
    expect(warehouseWarnings(w({ sealOnPapers: "S1", sealArrived: "S2" }))).toEqual([{ tone: "red", text: "Seal differs: S1 on the papers, S2 on the door" }]);
    expect(warehouseWarnings(w({ kind: "export", status: "Closed" })).map((x) => x.text)).toEqual(["VGM not sent"]);
    const sent = w({ kind: "export", status: "Closed", vgmSentAt: "2026-12-20T08:00:00Z", vgmDiffers: true });
    expect(warehouseWarnings(sent)).toHaveLength(1);
    expect(vgmWords(sent)).toBe("VGM sent 20.12.2026");
  });
});

describe("what a save writes over", () => {
  const box = (containerNumber: string, day: string, differs: { jobNumber: string; day: string }[] = [], shipments = [{ id: "a", jobNumber: "CZLCL1" }]) =>
    ({ containerNumber, shipments, mayRecord: shipments.length > 0, milestones: [{ kind: "discharged", label: "Discharged", day, by: "", differs }] }) as unknown as interfaces.MasterJobTrackedBox;

  it("is each other day there is, not the same one nor an empty one", () => {
    const boxes = [box("A", "2026-12-10"), box("B", ""), box("C", "2026-12-12", [{ jobNumber: "CZLCL2", day: "2026-12-11" }, { jobNumber: "CZLCL3", day: "" }])];
    expect(replacedDays(boxes, "discharged", "2026-12-12")).toEqual(["A: 10.12.2026", "C: CZLCL2: 11.12.2026"]);
    expect(replacedDays(boxes, "discharged", "")).toEqual([]);
    expect(differsWords(boxes[2]!.milestones[0]!)).toBe("CZLCL2: 11.12.2026, CZLCL3: none");
  });

  it("is each other container's own free time, also a day the carrier stated", () => {
    const free = (freeTimeDays: number | null, lastFreeDayStated = "", freeTimeFrom = "discharge") => ({ freeTimeDays, freeTimeFrom, lastFreeDayStated });
    const at = (containerNumber: string, freeTime: ReturnType<typeof free>, freeTimeDiffers: string[] = []) => ({ containerNumber, freeTime, freeTimeDiffers }) as unknown as interfaces.MasterJobTrackedBox;
    const boxes = [at("A", free(null, "", "gate_out")), at("B", free(null, "2026-12-20")), at("C", free(7)), at("D", free(10)), at("E", free(10, "", "gate_out")), at("F", free(10), ["CZLCL2"])];
    expect(replacedFreeTimes(boxes, free(10))).toEqual(["B: carrier's date 20.12.2026", "C: 7 d from discharge", "E: 10 d from leaving the terminal", "F: another on CZLCL2"]);
    expect(replacedFreeTimes([boxes[1]!], free(null, "2026-12-20", "gate_out"))).toEqual([]);
  });

  it("goes to no container without a shipment", () => {
    expect(recordable([box("A", ""), box("B", "", [], [])]).map((b) => b.containerNumber)).toEqual(["A"]);
  });
});

it("asks about an import's day before its voyage, by the departure, else by 60 days before the arrival", () => {
  const mj = { actualDeparture: null, estimatedDeparture: null, actualArrival: null, estimatedArrival: null };
  expect(beforeVoyage("2026-01-10", mj)).toBe("");
  expect(beforeVoyage("2026-12-01", { ...mj, estimatedDeparture: "2026-12-02" })).toBe("01.12.2026 is before the ETD 02.12.2026");
  expect(beforeVoyage("2026-12-02", { ...mj, actualDeparture: "2026-12-02" })).toBe("");
  expect(beforeVoyage("2026-10-31", { ...mj, estimatedArrival: "2026-12-31" })).toBe("31.10.2026 is more than 60 days before the ETA 31.12.2026");
  expect(beforeVoyage("2026-11-01", { ...mj, estimatedArrival: "2026-12-31" })).toBe("");
});
