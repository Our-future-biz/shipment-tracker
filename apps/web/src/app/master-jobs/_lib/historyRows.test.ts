import { describe, expect, it } from "vitest";
import { historyRows } from "./historyRows";

const SEA = { freightMode: "Sea Freight", tradeDirection: "Import" };
const PEOPLE = new Map([["eva@firm.cz", "Eva Malá"]]);
type Entry = Parameters<typeof historyRows>[0][number]["entries"][number];
const entry = (over: Partial<Entry>): Entry => ({ id: "h1", field: "vessel", subject: "", oldValue: null, newValue: null, cut: false, changedAt: "2026-12-30T10:05:00.000Z", userName: "Eva Malá", userEmail: "eva@firm.cz", ...over });
const row = (over: Partial<Entry>, names = SEA) => historyRows([{ entries: [entry(over)] }], names, PEOPLE)[0]!;

describe("a master job's history", () => {
  it("names a field as its page does, in the words of the freight mode", () => {
    expect(row({ field: "masterBolNumber" }).label).toBe("Master BoL Number");
    expect(row({ field: "masterBolNumber" }, { freightMode: "Air Freight", tradeDirection: "Import" }).label).toBe("MAWB Number");
    expect(row({ field: "originalsReceivedDate" }).label).toBe("Carrier's Originals Received");
    expect(row({ field: "vgmClosingTime" }).label).toBe("VGM Closing, time");
    expect(row({ field: "equipment" }).label).toBe("Equipment");
    // The number changes when a Load Type is chosen.
    expect(row({ field: "mczNumber", oldValue: "MCZ00000001", newValue: "MCZCONSOL00000001" })).toMatchObject({ label: "Master Job", to: "MCZCONSOL00000001" });
  });

  it("shows days, weights in kg and people as the page does", () => {
    expect(row({ field: "estimatedArrival", oldValue: "2026-12-30", newValue: "2027-01-02" })).toMatchObject({ from: "30.12.2026", to: "02.01.2027" });
    // A reference that looks like a day is left as it was typed.
    expect(row({ field: "bookingNumber", newValue: "2027-01-15" }).to).toBe("2027-01-15");
    expect(row({ field: "handOver", newValue: "old@firm.cz → eva@firm.cz: ill" }).to).toBe("old@firm.cz → Eva Malá: ill");
    expect(row({ field: "totalWeightTons", newValue: "1.5" })).toMatchObject({ label: "Total Weight In KG", from: "", to: "1500" });
    expect(row({ field: "personInCharge", newValue: "eva@firm.cz" })).toMatchObject({ label: "Handled By", to: "Eva Malá" });
  });

  it("names a shipment or a container by its number", () => {
    expect(row({ field: "shipmentOff", subject: "CZLCL00000137", newValue: "Moved to MCZ00000058" })).toMatchObject({ label: "Shipment taken off: CZLCL00000137", to: "Moved to MCZ00000058" });
    expect(row({ field: "container", subject: "TGHU9890350" }).label).toBe("Container TGHU9890350");
  });

  it("says a container's milestone and free time in the page's words", () => {
    expect(row({ field: "discharged", subject: "TGHU9890350", newValue: "2026-12-10" })).toMatchObject({ label: "Discharged TGHU9890350", to: "10.12.2026" });
    expect(row({ field: "discharged", subject: "TGHU9890350" }, { freightMode: "Rail Freight", tradeDirection: "Import" }).label).toBe("Unloaded TGHU9890350");
    expect(row({ field: "empty_returned", subject: "TGHU9890350", oldValue: "2026-12-10", newValue: "Taken back: wrong box" })).toMatchObject({ label: "Empty returned TGHU9890350", from: "10.12.2026", to: "Taken back: wrong box" });
    expect(row({ field: "freeTime", subject: "TGHU9890350", newValue: "7 d from discharge, carrier's date 2026-12-28" })).toMatchObject({ label: "Free time TGHU9890350", to: "7 d from discharge, carrier's date 28.12.2026" });
  });

  it("says who and when, on Prague's clock", () => {
    expect(row({})).toMatchObject({ who: "Eva Malá", email: "eva@firm.cz", when: "30.12.2026 11:05" });
    expect(row({ userName: "", userEmail: "" }).who).toBe("The name could not be read");
  });
});
