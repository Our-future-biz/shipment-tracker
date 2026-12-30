import { describe, expect, it } from "vitest";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { compareMarks, compareStages, holdsContainer, isMine, showsState, stageFromShipments, stageWords, thisWeek } from "./masterJobState";

type State = MasterJobItem["state"];
const job = (stage: State["stage"], reached = 0, of = 0, freightMode = "Sea Freight") => ({ state: { stage, reached, of }, freightMode, houseFreightMode: "" });

describe("a master job's state", () => {
  it("reads in words, with the count while some are still to come", () => {
    expect(stageWords(job("in_warehouse", 4, 6))).toBe("In warehouse 4/6");
    expect(stageWords(job("delivered", 5, 6))).toBe("Delivered 5/6");
    expect(stageWords(job("delivered", 6, 6))).toBe("Delivered");
    expect(stageWords(job("sailed"))).toBe("Sailed");
    expect(stageWords(job("sailed", 0, 0, "Air Freight"))).toBe("Departed");
    expect(stageWords({ ...job("sailed", 0, 0, ""), houseFreightMode: "Rail Freight" })).toBe("Departed");
  });

  it("sorts in the order of the stages, then by how many are there", () => {
    const sorted = [job("done"), job("delivered", 5, 6), job("booked"), job("delivered", 1, 6), job("arrived")].sort(compareStages);
    expect(sorted.map(stageWords)).toEqual(["Booked", "Arrived", "Delivered 1/6", "Delivered 5/6", "Done"]);
  });

  it("moves the progress bar on, to its end once all are delivered or it is Done", () => {
    const at = (...s: Parameters<typeof job>) => stageFromShipments(job(...s).state);
    expect([at("booked", 0, 2), at("sailed", 0, 2), at("in_warehouse", 1, 2), at("delivered", 1, 2), at("delivered", 2, 2), at("done", 0, 2)]).toEqual([0, 0, 4, 5, 6, 6]);
    // Every shipment cancelled: its own dates say how far it got.
    expect(at("done", 0, 0)).toBe(0);
  });

  it("is listed as Active unless it is Done, and always under All", () => {
    const shown = (param: string) => (["booked", "delivered", "done"] as const).filter((stage) => showsState(param, job(stage).state));
    expect(shown("")).toEqual(["booked", "delivered"]);
    expect(shown("done")).toEqual(["done"]);
    expect(shown("all")).toEqual(["booked", "delivered", "done"]);
  });
});

describe("the morning list", () => {
  it("counts a week from Monday to Sunday, over the new year and on a Sunday too", () => {
    expect(thisWeek("2026-12-30")).toBe("2026-12-28,2027-01-03");
    expect(thisWeek("2027-01-03")).toBe("2026-12-28,2027-01-03");
    expect(thisWeek("2027-01-04")).toBe("2027-01-04,2027-01-10");
  });

  it("takes as mine what I handle or cover, and nothing with nobody signed in", () => {
    expect(isMine({ personInCharge: "Eva@firma.cz ", holidayCover: "" }, "eva@firma.cz")).toBe(true);
    expect(isMine({ personInCharge: "jan@firma.cz", holidayCover: "eva@firma.cz" }, "eva@firma.cz")).toBe(true);
    expect(isMine({ personInCharge: "", holidayCover: "" }, "")).toBe(false);
  });

  it("puts more red marks first", () => {
    const marked = (...tones: ("red" | "amber")[]) => ({ marks: tones.map((tone) => ({ tone })) }) as Pick<MasterJobItem, "marks">;
    expect([marked(), marked("amber", "amber"), marked("red"), marked("red", "amber")].sort(compareMarks).map((m) => m.marks.length)).toEqual([2, 1, 2, 0]);
  });

  it("finds a container typed with its dash or spaces, from four signs on", () => {
    expect(holdsContainer(["TESU2061527"], "tesu 206152-7")).toBe(true);
    expect(holdsContainer(["TESU2061527"], "TE-S")).toBe(false);
    expect(holdsContainer([], "TESU2061527")).toBe(false);
  });
});
