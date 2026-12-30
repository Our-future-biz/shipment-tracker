import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import {
  belongsHere,
  choiceTitle,
  fieldsWithoutMbl,
  giveContainers,
  housesBolToFile,
  housesOfBatch,
  housesToChoose,
  masterJobOfHouses,
  masterJobOptions,
  masterJobValueOver,
  masterJobsWithBol,
  masterJobsWithBooking,
  sealHousesFromMbl,
  sharedHouseDetails,
  shouldPrefetchBatch,
  startsChosen,
  withHousesAssigned,
} from "./preAlertHouses";

const house = (bol: string, more: Record<string, string> = {}) => ({ "House BoL Number": "H", ...(bol ? { "Master BoL Number": bol } : {}), ...more });
const job = (id: string, more: Partial<interfaces.MasterJobItem> = {}) =>
  ({ id, mczNumber: `MCZ-${id}`, masterBolNumber: "", bookingNumber: "", vessel: "", voyage: "", ...more }) as interfaces.MasterJobItem;

// Decision 18: House B/Ls with different Master B/Ls went under one master job.
describe("housesToChoose", () => {
  const ask = (houses: Record<string, string>[], over: Partial<Parameters<typeof housesToChoose>[1]> = {}) =>
    housesToChoose(houses, { from: 0, made: [], choice: {}, target: "", ...over });

  it("asks when two Master B/Ls are named, or one that is not the master job's", () => {
    expect(ask([house("A1"), house("B2"), house("")])).toEqual([0, 1, 2]);
    expect(ask([house("A1"), house("B2")], { target: "A1" })).toEqual([0, 1]);
    expect(ask([house("B2")], { target: "A1" })).toEqual([0]);
  });

  it("asks nothing when they agree, spelling aside, or name none", () => {
    expect(ask([house("A-1"), house("a1"), house("")])).toEqual([]);
    expect(ask([house("A 1")], { target: "A1" })).toEqual([]);
    expect(ask([house(""), house("")], { target: "A1" })).toEqual([]);
  });

  it("asks once: a house decided, reviewed or made before is not asked about again, a later batch's is", () => {
    const houses = [house("A1"), house("B2"), house("A1"), house("C3")];
    const choice = { 0: true, 1: false };
    expect(ask(houses.slice(0, 3), { from: 2, choice })).toEqual([]);
    expect(ask(houses, { from: 2, choice })).toEqual([2, 3]);
    expect(ask([house("A1"), house("B2")], { target: "A1", made: [null, { id: "s", number: "CZ1" }] })).toEqual([]);
  });

  it("ticks in advance only the houses of a known Master B/L", () => {
    expect(startsChosen(house("a-1"), "A1")).toBe(true);
    expect(startsChosen(house(""), "A1")).toBe(true);
    expect(startsChosen(house("B2"), "A1")).toBe(false);
    expect(startsChosen(house("A1"), "")).toBe(false);
  });
});

// Retest: a house left out could not get its own master job when the pre-alert was read again.
describe("the houses of a new master job made beside the one found", () => {
  const onOne = { id: "s", number: "CZ1", masterJob: { id: "a", number: "MCZ-a", masterBol: "A1" } };

  it("are not the ones left out, nor those on a master job already", () => {
    expect(belongsHere(true, null, true)).toBe(true);
    expect(belongsHere(undefined, undefined, true)).toBe(true);
    expect(belongsHere(undefined, { id: "s", number: "CZ1" }, true)).toBe(true);
    expect(belongsHere(undefined, onOne, true)).toBe(false);
    expect(belongsHere(undefined, onOne, false)).toBe(true);
    expect(belongsHere(false, null, false)).toBe(false);
  });

  it("are named for what they are", () => {
    expect(choiceTitle([house("A1"), house("B2")])).toBe("These House B/Ls name different Master B/Ls");
    expect(choiceTitle([house("B2"), house("b-2"), house("")])).toBe("These House B/Ls name another Master B/L");
    expect(choiceTitle([house("B2")])).toBe("This House B/L names another Master B/L");
  });
});

// Review of MJ30: a new master job in place of the one found was offered the found one's booking, vessel and dates.
describe("what a house has only from the Master B/L's page", () => {
  const page = { "Master BoL Number": "A", "Container Number": "MSKU1234565", "Seal Number": "S1" };
  const batch: Parameters<typeof housesOfBatch>[0] = {
    shipments: [
      { Shipper: "ONE", "Booking Number": "BK1", Vessel: "EVER A", POD: "Praha (CZPRG)", "Trade Direction": "Import", "Container Number": "MSKU1234565" },
      { Shipper: "TWO", "Booking Number": "BK1", Vessel: "EVER A", Destination: "Linz (ATLNZ)", POD: "Praha (CZPRG)", "Trade Direction": "Import" },
    ],
    // The second one names the vessel itself.
    filledFromMbl: [
      { "Booking Number": "", Vessel: "", POD: "", "Trade Direction": "" },
      { "Booking Number": "", POD: "", "Trade Direction": "EXP" },
    ],
  };
  const [one, two] = housesOfBatch(batch, page) as [ReturnType<typeof housesOfBatch>[0], ReturnType<typeof housesOfBatch>[0]];

  it("is told from what the house said itself", () => {
    expect(one.read).toMatchObject({ "Booking Number": "BK1", Vessel: "EVER A", "Seal Number": "S1" });
    expect(one.own).toEqual({ Shipper: "ONE", "Container Number": "MSKU1234565", "Freight Mode": "Sea Freight" });
    expect(two.own).toEqual({ Shipper: "TWO", Vessel: "EVER A", Destination: "Linz (ATLNZ)", "Trade Direction": "Export", "Freight Mode": "Sea Freight" });
    // Shared by both as filled, by neither itself.
    expect(sharedHouseDetails([one.read, two.read])).toMatchObject({ "Booking Number": "BK1", Vessel: "EVER A" });
    expect(sharedHouseDetails([one.own, two.own])).toEqual({ "Freight Mode": "Sea Freight" });
  });

  it("is nothing when the server names nothing", () => {
    const [only] = housesOfBatch({ shipments: [{ Vessel: "EVER A" }] }, null);
    expect(only!.own).toEqual(only!.read);
  });

  it("goes off the review on screen, where what the user typed or unticked stays", () => {
    const field = (column: string, extractedValue: string, approved = true) => ({ column, extractedValue, existingValue: "", hasConflict: false, approved });
    const before = [field("Shipper", "ONE", false), field("Booking Number", "BK1"), field("Vessel", "EVER B"), field("Trade Direction", "Import")];
    expect(fieldsWithoutMbl(before, one)).toEqual([field("Shipper", "ONE", false), field("Vessel", "EVER B")]);
    expect(fieldsWithoutMbl([field("Trade Direction", "Import", false)], two)).toEqual([field("Trade Direction", "Export", false)]);
    // A direction the page's port had taken off comes back.
    expect(fieldsWithoutMbl([], { read: {}, own: { "Trade Direction": "Import" } })).toEqual([field("Trade Direction", "Import")]);
  });
});

// Review of MJ30: a shipment made before and added after the first filing got no seal.
describe("sealHousesFromMbl", () => {
  afterEach(() => vi.restoreAllMocks());
  const read = [{ containerNumber: "MSKU1234565", sealNumber: "S1", type: "", shipmentIds: [] }];
  const on = (rows: { containerNumber: string; sealNumber: string }[]) => {
    vi.spyOn(api.shipments, "shipmentGet").mockResolvedValue({ shipment: { containers: rows } } as never);
    return vi.spyOn(api.shipments, "shipmentUpdate").mockResolvedValue({} as never);
  };
  const houses = [{ id: "a", containerNumber: "MSKU1234565, TCLU7654320" }];

  it("puts the seal on the shipment's own row, held to the rows it saw", async () => {
    const rows = [{ containerNumber: "MSKU1234565", sealNumber: "" }, { containerNumber: "TCLU7654320", sealNumber: "" }];
    const update = on(rows);
    expect(await sealHousesFromMbl(houses, read, [])).toEqual([]);
    expect(update).toHaveBeenCalledExactlyOnceWith("a", { containers: [{ ...rows[0], sealNumber: "S1" }, rows[1]], expectedContainers: rows });
  });

  it("keeps another seal and names it, and writes nothing then", async () => {
    const update = on([{ containerNumber: "MSKU1234565", sealNumber: "OTHER" }]);
    expect(await sealHousesFromMbl(houses, read, [])).toEqual([{ containerNumber: "MSKU1234565", read: "S1", onFile: "OTHER" }]);
    expect(update).not.toHaveBeenCalled();
  });

  it("does not read a shipment without the container, nor any when none is given", async () => {
    on([]);
    await sealHousesFromMbl([{ id: "b", containerNumber: "TCLU7654320" }], read, []);
    await sealHousesFromMbl([], read, []);
    expect(api.shipments.shipmentGet).not.toHaveBeenCalled();
  });
});

// MJ30 #201: a pre-alert without a Master B/L page left its master job empty.
describe("sharedHouseDetails", () => {
  const one = { Vessel: "MSC ANNA", POL: "Shanghai (CNSHA)", "Estimated Departure": "2026-12-01", Shipper: "X", "Container Number": "ACLU9821217", "Seal Number": "S1" };

  it("takes what every house has alike, never a party or a Master B/L", () => {
    expect(sharedHouseDetails([{ ...one, "Master BoL Number": "A1" }, { ...one, POL: "Ningbo (CNNGB)" }])).toEqual({
      Vessel: "MSC ANNA",
      "Estimated Departure": "2026-12-01",
      "Container Number": "ACLU9821217",
      "Seal Number": "S1",
    });
  });

  it("leaves out what one lacks, and the containers when the houses are in different ones", () => {
    expect(sharedHouseDetails([one, { Vessel: "MSC ANNA", "Container Number": "MSKU1234565", "Seal Number": "S1" }])).toEqual({ Vessel: "MSC ANNA" });
    expect(sharedHouseDetails([one, {}])).toBeNull();
    expect(sharedHouseDetails([])).toBeNull();
  });
});

// MJ30 #195: the review showed the house's value, the shipment got the master job's.
describe("masterJobValueOver", () => {
  const on = job("m", { vessel: "EVER GIVEN", loadType: "LCL" });

  it("names the master job's value where it goes over the one read, the one about to be filed first", () => {
    expect(masterJobValueOver("Vessel", "MSC ANNA", on, {})).toBe("EVER GIVEN");
    expect(masterJobValueOver("Vessel", "MSC ANNA", on, { Vessel: "COSCO STAR" })).toBe("COSCO STAR");
    expect(masterJobValueOver("Master BoL Number", "A1", undefined, { "Master BoL Number": "B2" })).toBe("B2");
  });

  it("says nothing of the same value, a blank one, or a field the shipment keeps", () => {
    expect(masterJobValueOver("Vessel", "EVER GIVEN", on, {})).toBe("");
    expect(masterJobValueOver("Voyage", "12E", on, {})).toBe("");
    expect(masterJobValueOver("Vessel", "", on, {})).toBe("");
    expect(masterJobValueOver("Shipper", "X", on, { Shipper: "Y" })).toBe("");
    expect(masterJobValueOver("Master BoL Number", "a-1", undefined, { "Master BoL Number": "A1" })).toBe("");
  });
});

describe("the master job there is already", () => {
  const made = (id: string, masterBol = "", cancelled = false) => ({ id: "s", number: "CZ1", masterJob: { id, number: `MCZ-${id}`, masterBol }, ...(cancelled ? { cancelled } : {}) });

  // MJ30 #193
  it("is the one the houses made before are on, when it has no Master B/L or the same", () => {
    expect(masterJobOfHouses([made("a"), null, made("a")], "A1")).toEqual({ id: "a", number: "MCZ-a" });
    expect(masterJobOfHouses([made("a", "a-1")], "A1")).toEqual({ id: "a", number: "MCZ-a" });
    expect(masterJobOfHouses([made("a", "B2")], "A1")).toBeNull();
    expect(masterJobOfHouses([made("a"), made("b")], "")).toBeNull();
    expect(masterJobOfHouses([made("a", "", true)], "")).toBeNull();
    expect(masterJobOfHouses([null, { id: "s", number: "CZ1" }], "")).toBeNull();
  });

  it("is found by Master B/L and by booking, spelling aside; blank ones match nothing", () => {
    const jobs = [job("a", { masterBolNumber: "HLCU 1", bookingNumber: "BK-9" }), job("b", { masterBolNumber: "hlcu1" }), job("c")];
    expect(masterJobsWithBol(jobs, "HLCU1", "a").map((m) => m.id)).toEqual(["b"]);
    expect(masterJobsWithBol(jobs, "")).toEqual([]);
    expect(masterJobsWithBooking(jobs, "bk9").map((m) => m.id)).toEqual(["a"]);
    expect(masterJobsWithBooking(jobs, undefined)).toEqual([]);
  });

  // MJ30 #198
  it("is picked from a list with the newest first, found by its B/L or vessel too", () => {
    expect(masterJobOptions(["MCZ1", "MCZ2"], [{ mczNumber: "MCZ2", masterBolNumber: "A1", bookingNumber: "", vessel: "MSC ANNA", voyage: "12E" }])).toEqual([
      { value: "MCZ2", label: "MCZ2 · A1 · MSC ANNA 12E" },
      { value: "MCZ1", label: "MCZ1" },
    ]);
  });
});

// MJ30 #190: a seal corrected on the Master B/L stayed on the master job, the shipments kept the wrong one.
describe("withHousesAssigned", () => {
  const line = (containerNumber: string, shipmentIds: string[] = []) => ({ containerNumber, sealNumber: "S", type: "", shipmentIds });
  const on = (id: string, containerNumber: string, status = "") => ({ id, containerNumber, status });

  it("gives each container read to the shipments that carry it, once, and never to a cancelled one", () => {
    const houses = [on("a", "ACLU9821217"), on("b", "ACLU9821217, MSKU1234565"), on("c", "ACLU9821217", "Cancelled Shipment"), on("d", "")];
    const got = withHousesAssigned([line("ACLU9821217", ["a"]), line("MSKU1234565")], houses, new Set(["ACLU9821217"]), "Cancelled Shipment");
    expect(got.containers.map((c) => c.shipmentIds)).toEqual([["a", "b"], []]);
    expect(got.assigned).toBe(1);
  });

  it("changes nothing when each has its container", () => {
    const lines = [line("ACLU9821217", ["a"])];
    expect(withHousesAssigned(lines, [on("a", "ACLU9821217")], new Set(["ACLU9821217"]), "Cancelled Shipment")).toEqual({ containers: lines, assigned: 0 });
  });
});

// MJ31-3434: the Master B/L was read first, the House B/Ls later: its container stayed without them.
describe("giveContainers", () => {
  afterEach(() => vi.restoreAllMocks());
  const line = (containerNumber: string, sealNumber: string, shipmentIds: string[] = []) => ({ containerNumber, sealNumber, type: "", shipmentIds });
  const on = (own: { containerNumber: string; sealNumber: string }[]) => {
    vi.spyOn(api.shipments, "shipmentGet").mockResolvedValue({ shipment: { containers: own } } as never);
    return vi.spyOn(api.shipments, "masterJobContainersUpdate").mockResolvedValue({} as never);
  };
  const house = { id: "b", containerNumber: "MSKU7000076", status: "" };

  it("puts the shipment on the container it carries, held to the containers seen, and names its own seal that gave way", async () => {
    const containers = [line("MSKU7000076", "TS16Z", ["a"]), line("OOLU7000057", "X")];
    const update = on([{ containerNumber: "MSKU7000076", sealNumber: "OWN" }]);
    expect(await giveContainers("m", { containers }, house, "Cancelled Shipment")).toEqual({ assigned: 1, replaced: [{ containerNumber: "MSKU7000076", read: "OWN", onFile: "TS16Z" }] });
    expect(update).toHaveBeenCalledExactlyOnceWith("m", { containers: [{ ...containers[0], shipmentIds: ["a", "b"] }, containers[1]], expectedContainers: containers });
  });

  it("says nothing of a seal the master job does not have: the shipment keeps its own", async () => {
    on([{ containerNumber: "MSKU7000076", sealNumber: "OWN" }]);
    expect(await giveContainers("m", { containers: [line("MSKU7000076", "")] }, house, "Cancelled Shipment")).toEqual({ assigned: 1, replaced: [] });
  });

  it("writes nothing for one that has it already, carries another, or is cancelled", async () => {
    const update = on([]);
    const containers = [line("MSKU7000076", "TS16Z", ["b"])];
    expect((await giveContainers("m", { containers }, house, "Cancelled Shipment")).assigned).toBe(0);
    expect((await giveContainers("m", { containers }, { ...house, id: "c", containerNumber: "OOLU7000057" }, "Cancelled Shipment")).assigned).toBe(0);
    expect((await giveContainers("m", { containers }, { ...house, id: "c", status: "Cancelled Shipment" }, "Cancelled Shipment")).assigned).toBe(0);
    expect(update).not.toHaveBeenCalled();
  });
});

describe("housesBolToFile", () => {
  const base = { housesMbl: "TOLX1", ticked: true, filed: false, onMasterJob: "", foundOrPicked: false, leftFound: false };

  it("is filed to a master job found by its shipments, picked empty, or made in place of the one found (MJ31-3389, 3390, 3405)", () => {
    expect(housesBolToFile({ ...base, foundOrPicked: true })).toBe("TOLX1");
    expect(housesBolToFile({ ...base, leftFound: true })).toBe("TOLX1");
  });

  it("is not filed again, over the master job's own, unticked, or where the new one is made with it", () => {
    expect(housesBolToFile(base)).toBe("");
    for (const over of [{ ticked: false }, { filed: true }, { onMasterJob: "OTHER" }]) expect(housesBolToFile({ ...base, foundOrPicked: true, ...over })).toBe("");
  });
});

// After Back from a pre-alert's review the reading stays ready: the review of another destination read the next batch.
describe("shouldPrefetchBatch", () => {
  const ready = { destination: "masterjob", step: "review", ready: true, loading: false, failed: false, batchIndex: 1, totalBatches: 3, housesLeft: 2 } as const;

  it("reads the next batch on the pre-alert's review while few houses are left", () => {
    expect(shouldPrefetchBatch(ready)).toBe(true);
    expect(shouldPrefetchBatch({ ...ready, housesLeft: 4 })).toBe(false);
  });

  it("reads nothing on the review of another destination", () => {
    for (const destination of ["shipment", "customs", "invoicing", "booking", "quote"] as const) {
      expect(shouldPrefetchBatch({ ...ready, destination })).toBe(false);
    }
  });

  it("reads nothing once the review is left, while one is on its way, after a failure or with every batch read", () => {
    expect(shouldPrefetchBatch({ ...ready, step: "upload" })).toBe(false);
    expect(shouldPrefetchBatch({ ...ready, ready: false })).toBe(false);
    expect(shouldPrefetchBatch({ ...ready, loading: true })).toBe(false);
    expect(shouldPrefetchBatch({ ...ready, failed: true })).toBe(false);
    expect(shouldPrefetchBatch({ ...ready, batchIndex: 3 })).toBe(false);
  });
});
