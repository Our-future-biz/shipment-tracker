import { describe, expect, it, vi } from "vitest";
// The figures' rule sits beside code that throws the API's errors: a stand-in for the Encore runtime.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
import { changeEntry } from "../lib/coLoadingLog";
import { containerPart, factsForMasterJob, masterJobFactsDiff, masterJobKindRefusal, masterJobRows, oddOnMasterJobRefusal, putOnRefusal, sameChanges } from "../lib/coLoadingMasterJob";

describe("a sailing's Master Job (Council Outlay 14, C2)", () => {
  const shipments = [
    { shipmentId: "b", jobNumber: "CZLCL2", customer: "Beta", masterJobId: "mj-1" },
    { shipmentId: "a", jobNumber: "CZLCL1", customer: "Alfa", masterJobId: null },
    { shipmentId: "c", jobNumber: "CZLCL3", customer: "Gama", masterJobId: "mj-9" },
  ];

  it("says where each of the sailing's shipments stands beside its Master Job", () => {
    expect(masterJobRows(shipments, "mj-1").map((r) => [r.jobNumber, r.place])).toEqual([
      ["CZLCL1", "none"],
      ["CZLCL2", "on"],
      ["CZLCL3", "other"],
    ]);
    // No Master Job on the sailing: one in a Master Job is in another.
    expect(masterJobRows(shipments, null).map((r) => r.place)).toEqual(["none", "other", "other"]);
  });

  it("puts on only the sailing's own shipments, and none that is in another Master Job", () => {
    const rows = masterJobRows(shipments, "mj-1");
    expect(putOnRefusal(["a"], rows)).toBeNull();
    expect(putOnRefusal(["a", "b"], rows)).toBeNull();
    expect(putOnRefusal([], rows)).toContain("Tick the shipments");
    expect(putOnRefusal(["x"], rows)).toContain("no longer on this sailing");
    expect(putOnRefusal(["a", "c"], rows)).toBe("CZLCL3 is in another Master Job: take it off that one first.");
  });

  it("marks a Short-shipped shipment and puts it on only once confirmed, naming it", () => {
    const rows = masterJobRows([...shipments, { shipmentId: "d", jobNumber: "CZLCL4", customer: "Delta", masterJobId: null, loadState: "short_shipped" }], "mj-1");
    expect(rows.filter((r) => r.shortShipped).map((r) => r.jobNumber)).toEqual(["CZLCL4"]);
    expect(putOnRefusal(["a", "d"], rows)).toContain("CZLCL4 is marked Short-shipped: it was not in this box.");
    expect(putOnRefusal(["a", "d"], rows, true)).toBeNull();
    expect(putOnRefusal(["a"], rows)).toBeNull();
  });

  it("gives a new Master Job the sailing's vessel and dates where it has none, never a week or the ports", () => {
    const empty = { vessel: "", voyage: "", estimatedDeparture: null, closingDate: null };
    const sailing = { vessel: "MSC Anna", voyage: "445W", departureDate: "2026-12-05", cutoffDate: "2026-12-01" };
    expect(factsForMasterJob(sailing, empty)).toEqual({ vessel: "MSC Anna", voyage: "445W", estimatedDeparture: "2026-12-05", closingDate: "2026-12-01" });
    // What its shipments already agreed on stays.
    expect(factsForMasterJob(sailing, { vessel: "msc anna", voyage: "445W", estimatedDeparture: "2026-12-04", closingDate: null })).toEqual({ closingDate: "2026-12-01" });
    // Another ship's vessel never gets this sailing's dates.
    expect(factsForMasterJob(sailing, { vessel: "MSC Other", voyage: "77E", estimatedDeparture: null, closingDate: null })).toEqual({});
    expect(factsForMasterJob({ ...sailing, vessel: "WEEK 51", voyage: "" }, { vessel: "MSC Other", voyage: "77E", estimatedDeparture: null, closingDate: null })).toEqual({ estimatedDeparture: "2026-12-05", closingDate: "2026-12-01" });
    // A week names no vessel.
    expect(factsForMasterJob({ ...sailing, vessel: "WEEK 51", voyage: "" }, empty)).toEqual({ estimatedDeparture: "2026-12-05", closingDate: "2026-12-01" });
    expect(factsForMasterJob({ vessel: "WEEK 51", voyage: "", departureDate: null, cutoffDate: null }, empty)).toEqual({});
  });

  it("takes the vessel and the voyage as a pair: never the sailing's voyage beside the shipments' vessel", () => {
    const sailing = { vessel: "MSC Anna", voyage: "445W", departureDate: null, cutoffDate: null };
    expect(factsForMasterJob(sailing, { vessel: "MSC Other", voyage: "", estimatedDeparture: null, closingDate: null })).toEqual({});
    expect(factsForMasterJob(sailing, { vessel: "", voyage: "77E", estimatedDeparture: null, closingDate: null })).toEqual({});
    expect(factsForMasterJob(sailing, { vessel: " ", voyage: "", estimatedDeparture: null, closingDate: null })).toEqual({ vessel: "MSC Anna", voyage: "445W" });
  });

  it("gives the sailing's voyage to a Master Job that names the same ship and no voyage (SHP-2821)", () => {
    const sailing = { vessel: "TEST VESSEL", voyage: "TV01", departureDate: "2026-12-20", cutoffDate: null };
    const has = { vessel: " test vessel", voyage: "", estimatedDeparture: "2026-12-20", closingDate: null };
    expect(factsForMasterJob(sailing, has)).toEqual({ voyage: "TV01" });
    expect(factsForMasterJob({ ...sailing, voyage: "" }, has)).toEqual({});
    expect(factsForMasterJob(sailing, { ...has, voyage: "TV00" })).toEqual({});
    // A week names no ship.
    expect(factsForMasterJob({ ...sailing, vessel: "WEEK 51" }, { ...has, vessel: "WEEK 51" })).toEqual({});
  });

  it("stands in the sailing's history", () => {
    const entry = changeEntry({ containerNo: 0, kind: "master_job", oldAmount: null, newAmount: null, oldNote: "", newNote: "MCZLCL00000012", changedByName: "Jana", changedAt: new Date("2026-11-24T09:00:00Z") });
    expect(entry?.text).toBe("Master Job: none → MCZLCL00000012");
  });
});

describe("a sailing beside its Master Job", () => {
  const sailing = { vessel: "MSC Anna", voyage: "445W", departureDate: "2026-12-10", cutoffDate: "2026-12-03", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", stage: "open" };
  const same = { vessel: "MSC Anna", voyage: "445W", estimatedDeparture: "2026-12-10", closingDate: "2026-12-03", actualDeparture: null, pol: "Shanghai (CNSHA)", pod: "HAMBURG (deham)", hub: "" };

  it("differs in nothing when they agree, and says what the sailing would change", () => {
    expect(masterJobFactsDiff(sailing, same)).toEqual({ changes: [], mismatches: [] });
    expect(masterJobFactsDiff(sailing, { ...same, vessel: "MSC Old", estimatedDeparture: null, pol: "Ningbo (CNNGB)" })).toEqual({
      changes: [
        { field: "vessel", label: "Vessel", old: "MSC Old", next: "MSC Anna" },
        { field: "estimatedDeparture", label: "ETD", old: "", next: "2026-12-10" },
      ],
      mismatches: [{ label: "Port of Loading", masterJob: "Ningbo (CNNGB)", sailing: "Shanghai (CNSHA)" }],
    });
  });

  it("leaves the plan alone once the Master Job has left, and shows an ATD that differs", () => {
    const left = { ...same, estimatedDeparture: "2026-12-08", actualDeparture: "2026-12-11" };
    expect(masterJobFactsDiff({ ...sailing, stage: "departed" }, left)).toEqual({ changes: [], mismatches: [{ label: "ATD", masterJob: "11.12.2026", sailing: "10.12.2026" }] });
    expect(masterJobFactsDiff({ ...sailing, stage: "departed" }, { ...left, actualDeparture: "2026-12-10" }).mismatches).toEqual([]);
    expect(masterJobFactsDiff({ ...sailing, stage: "departed" }, { ...left, vessel: "MSC Old" }).changes.map((c) => c.field)).toEqual(["vessel"]);
  });

  it("takes the same vessel and voyage in other capitals for the same", () => {
    expect(masterJobFactsDiff({ ...sailing, vessel: "TEST VESSEL" }, { ...same, vessel: "Test Vessel", voyage: "445w" }).changes).toEqual([]);
  });

  it("says that the Master Job has no ATD once the sailing has left, and only then", () => {
    const planned = { ...same, estimatedDeparture: "2026-12-08" };
    expect(masterJobFactsDiff({ ...sailing, stage: "departed" }, planned)).toEqual({
      changes: [{ field: "estimatedDeparture", label: "ETD", old: "2026-12-08", next: "2026-12-10" }],
      mismatches: [{ label: "ATD", masterJob: "none yet", sailing: "10.12.2026" }],
    });
    expect(masterJobFactsDiff({ ...sailing, stage: "arrived", departureDate: null }, planned).mismatches).toEqual([{ label: "ATD", masterJob: "none yet", sailing: "not given" }]);
    expect(masterJobFactsDiff({ ...sailing, stage: "closed" }, planned).mismatches).toEqual([]);
  });

  it("knows whether the differences confirmed are still the ones there are", () => {
    const now = masterJobFactsDiff(sailing, { ...same, vessel: "MSC Old", voyage: "1E" }).changes;
    expect(sameChanges([...now].reverse(), now)).toBe(true);
    expect(sameChanges(now.slice(1), now)).toBe(false);
    expect(sameChanges(now.map((c) => ({ ...c, old: "x" })), now)).toBe(false);
  });
});

describe("the Master Job a sailing may have", () => {
  const lcl = { mode: "sea_lcl", direction: "import" };
  const job = (more = {}) => ({ mczNumber: "MCZ7", freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: "Import", ...more });
  const house = (more = {}) => ({ jobNumber: "CZLCL1", status: "Booked [IMP]", freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: "Import", ...more });

  it("is one of the sailing's own kind", () => {
    expect(masterJobKindRefusal(lcl, job(), [house()])).toBeNull();
    // Stored in older words: the same mode.
    for (const freightMode of ["Sea", "Sea FCL", "Ocean Freight"]) expect(masterJobKindRefusal(lcl, job({ freightMode }), [house({ freightMode })])).toBeNull();
    // Nothing known of it yet: nothing to refuse.
    expect(masterJobKindRefusal(lcl, job({ freightMode: null, loadType: null, tradeDirection: null }), [])).toBeNull();
  });

  it("is refused by air, as a Full Load and in the opposite direction, saying why", () => {
    expect(masterJobKindRefusal(lcl, job({ freightMode: "Air Freight" }), [])).toBe("MCZ7 is Air Freight: only Sea LCL import Master Jobs can be linked to this sailing.");
    expect(masterJobKindRefusal(lcl, job({ loadType: "Full Load" }), [])).toContain("MCZ7 is Full Load");
    expect(masterJobKindRefusal(lcl, job({ tradeDirection: "Export" }), [])).toContain("MCZ7 is Export");
  });

  it("is judged by its shipments where it says nothing itself, cancelled ones left out", () => {
    const blank = job({ freightMode: null, loadType: null, tradeDirection: null });
    expect(masterJobKindRefusal(lcl, blank, [house({ tradeDirection: "Export" })])).toContain("MCZ7 holds CZLCL1, which is Export");
    expect(masterJobKindRefusal(lcl, blank, [house({ tradeDirection: "Export", status: "Cancelled Shipment" })])).toBeNull();
  });
});

// Test run MJ31, fault 69: a shipment changed to Full Load once on a Sea LCL sailing made an MCZFULL one its Master Job.
describe("the shipments put on a sailing's Master Job", () => {
  const lcl = { mode: "sea_lcl", direction: "import" };
  const one = (jobNumber: string, more = {}) => ({ jobNumber, freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: "Import", ...more });
  it("are of the sailing's own kind", () => {
    expect(oddOnMasterJobRefusal(lcl, [one("CZLCL1"), one("CZLCL2", { freightMode: "Sea FCL", loadType: "" })])).toBeNull();
  });
  it("are refused when one is not, by name and why", () => {
    expect(oddOnMasterJobRefusal(lcl, [one("CZLCL1"), one("CZLCL2", { loadType: "Full Load" })])).toBe("CZLCL2 is Full Load: only Sea LCL import shipments go on the Master Job of this sailing. Nothing was put on it: untick it to go on with the others.");
    expect(oddOnMasterJobRefusal(lcl, [one("CZLCL1", { freightMode: "Air Freight" }), one("CZLCL2", { tradeDirection: "Export" })])).toContain("CZLCL1 is Air Freight, CZLCL2 is Export: only");
  });
});

describe("the part of a shipment in one container", () => {
  const box = { packages: "4", grossWeight: "900", volume: "3.5" };
  it("is that container's dimension lines, what they lack from the container, and 0 for what nobody gave", () => {
    const line = { pieces: "2", weightPerPcKg: "100", lengthCm: "100", widthCm: "100", heightCm: "100" };
    expect(containerPart(box, [], [line])).toEqual({ colli: 2, weightKg: 200, volumeCbm: 2 });
    expect(containerPart(box, [], [{ ...line, weightPerPcKg: "" }])).toEqual({ colli: 2, weightKg: 900, volumeCbm: 2 });
    expect(containerPart(box, [], [])).toEqual({ colli: 4, weightKg: 900, volumeCbm: 3.5 });
    expect(containerPart({ packages: "", grossWeight: "", volume: "" }, [{ pieces: "3", grossWeight: "50" }], [])).toEqual({ colli: 3, weightKg: 50, volumeCbm: 0 });
  });
});
