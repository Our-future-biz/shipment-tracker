import { describe, expect, it } from "vitest";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { changesFor, changesWords, expectedOf, hourWithoutDay, looksRolled, scheduleChanges, scheduleOf, showsRow, type MasterJobOnVessel } from "./newSchedule";

const from = scheduleOf({ vessel: "MSC ANNA", voyage: "445W", estimatedDeparture: "2027-01-02", estimatedArrival: null, closingDate: "2026-12-30", closingTime: "12:00" } as MasterJobItem);

describe("a new schedule", () => {
  it("sends only what changed, held to what was shown", () => {
    expect(from.estimatedArrival).toBe("");
    const changes = scheduleChanges(from, { vessel: "MSC ANNA ", voyage: "446W", estimatedDeparture: "2027-01-09", closingTime: "" });
    expect(changes).toEqual({ voyage: "446W", estimatedDeparture: "2027-01-09", closingTime: "" });
    expect(expectedOf(from, changes)).toEqual({ voyage: "445W", estimatedDeparture: "2027-01-02", closingTime: "12:00" });
  });

  // MJ32-5658: only the day was sent, and the server dropped the old day's hour without a word.
  it("sends a moved closing with the hour the window shows, for the others on the vessel too", () => {
    const changes = scheduleChanges(from, { closingDate: "2027-01-06" });
    expect(changes).toEqual({ closingDate: "2027-01-06", closingTime: "12:00" });
    expect(expectedOf(from, changes)).toEqual({ closingDate: "2026-12-30", closingTime: "12:00" });
    expect(scheduleChanges(from, { closingDate: "2027-01-06", closingTime: "15:00" })).toEqual({ closingDate: "2027-01-06", closingTime: "15:00" });
    expect(scheduleChanges(from, { closingDate: "", closingTime: "" })).toEqual({ closingDate: "", closingTime: "" });
    expect(scheduleChanges(from, { siClosing: "2027-01-05" })).toEqual({ siClosing: "2027-01-05" });
    const other: MasterJobOnVessel = { id: "m2", mczNumber: "MCZ2", shipments: 1, pol: "Shanghai", pod: "", schedule: from };
    expect(changesFor(other, { pol: "Shanghai", pod: "" }, changes)).toEqual(changes);
  });

  it("looks rolled with another ship or voyage, not when the ship was not known or only its week", () => {
    expect(looksRolled(from, { voyage: "446W" })).toBe(true);
    expect(looksRolled(from, { estimatedDeparture: "2027-01-09" })).toBe(false);
    expect(looksRolled({ ...from, voyage: "" }, { voyage: "445W" })).toBe(false);
    for (const vessel of ["", "WEEK 2"]) expect(looksRolled({ ...from, vessel }, { vessel: "MSC BELLA", voyage: "1" })).toBe(false);
  });

  it("wants a day with an hour, and leaves the sea's own closings out by air unless one is there", () => {
    expect(hourWithoutDay({ ...from, siClosingTime: "10:00" })).toBe("siClosing");
    expect(hourWithoutDay(from)).toBeNull();
    expect([showsRow("vgmClosing", "Air Freight", from), showsRow("voyage", "Air Freight", from), showsRow("vgmClosing", "Sea Freight", from)]).toEqual([false, true, true]);
  });

  it("offers another master job the ship, and only the dates of the ports it shares", () => {
    const other = (pol: string, pod: string): MasterJobOnVessel => ({ id: "m2", mczNumber: "MCZ2", shipments: 1, pol, pod, schedule: { ...from, estimatedArrival: "2027-02-01" } });
    const changes = { voyage: "446W", estimatedDeparture: "2027-01-09", estimatedArrival: "2027-02-08", etaWarehouse: "2027-02-10" };
    expect(changesFor(other("Shanghai", "Rotterdam"), { pol: "shanghai", pod: "Hamburg" }, changes)).toEqual({ voyage: "446W", estimatedDeparture: "2027-01-09" });
    expect(changesFor(other("Ningbo", "Hamburg"), { pol: "Shanghai", pod: "Hamburg" }, changes)).toEqual({ voyage: "446W", estimatedArrival: "2027-02-08" });
    // Two with no port are not in the same one.
    expect(changesFor(other("", ""), { pol: "", pod: "" }, { estimatedDeparture: "2027-01-09" })).toEqual({});
  });

  it("is said in words, a closing with its hour", () => {
    expect(changesWords(from, { voyage: "446W", estimatedDeparture: "2027-01-09", closingDate: "2027-01-05" }, (key) => key)).toBe(
      "voyage 445W → 446W · estimatedDeparture 02.01.2027 → 09.01.2027 · closingDate 30.12.2026 12:00 → 05.01.2027 12:00",
    );
  });
});
