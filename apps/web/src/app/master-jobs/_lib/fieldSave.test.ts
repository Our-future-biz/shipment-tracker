import { describe, expect, it } from "vitest";
import { APIError, ErrCode } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { colleaguesValues, dayWarning, duplicateMasterBol, fieldSave, notSaved, originalsInHand, partySave, syncedLock, undone, wasSaved } from "./fieldSave";

const mj = (over: Partial<interfaces.MasterJobItem> = {}) =>
  ({ id: "m1", vessel: "ALFA", closingDate: "2026-12-20", closingTime: "12:00", totalWeightTons: "1.5", ...over }) as interfaces.MasterJobItem;
const refused = (changed: { field: string; now: string; name?: string }[]) => new APIError(409, { code: ErrCode.Aborted, message: "changed meanwhile", details: { changed } });

describe("a field of MBL Details as it is saved", () => {
  it("is held to the value the person saw", () => {
    expect(fieldSave(mj(), "vessel", "BETA", "ALFA", "Vessel")).toEqual({ label: "Vessel", typed: "BETA", data: { vessel: "BETA" }, expected: { vessel: "ALFA" } });
    expect(fieldSave(mj({ vessel: "" }), "vessel", "BETA", "", "Vessel").expected).toEqual({ vessel: "" });
    expect(fieldSave(mj(), "vessel", "BETA", undefined, "Vessel").expected).toBeUndefined();
  });

  it("holds to what was seen, not to what a colleague made of it while the field was open", () => {
    expect(fieldSave(mj({ vessel: "GAMA" }), "vessel", "BETA", "ALFA", "Vessel").expected).toEqual({ vessel: "ALFA" });
  });

  it("holds a cut-off to its day and its time", () => {
    const save = fieldSave(mj(), "closingDate", "2026-12-21 08:00", "2026-12-20 12:00", "Closing");
    expect(save.data).toEqual({ closingDate: "2026-12-21", closingTime: "08:00" });
    expect(save.expected).toEqual({ closingDate: "2026-12-20", closingTime: "12:00" });
  });

  it("holds the weight typed in kg to the tons as they are stored", () => {
    const save = fieldSave(mj(), "totalWeightKg", "2000", "1500", "Weight");
    expect(Object.keys(save.data)).toEqual(["totalWeightTons"]);
    expect(Number(save.data.totalWeightTons)).toBe(2);
    // As the screen words it, so what was seen is the stored value.
    expect(Object.keys(save.expected ?? {})).toEqual(["totalWeightTons"]);
    expect(Number(save.expected?.totalWeightTons)).toBe(1.5);
  });

  it("holds a party to the company it was linked to, or to its name", () => {
    const party = { name: "Beta", customerId: null };
    expect(partySave("shipper", party, { name: "Alfa", customerId: "c1" }, "Shipper")).toMatchObject({ data: { shipper: "Beta", shipperId: null }, expected: { shipperId: "c1" } });
    expect(partySave("shipper", party, { name: "Alfa" }, "Shipper").expected).toEqual({ shipperId: "", shipper: "Alfa" });
  });
});

describe("a save that was not taken", () => {
  it("says a colleague's value and the one typed", () => {
    const save = fieldSave(mj(), "vessel", "BETA", "ALFA", "Vessel");
    expect(notSaved(refused([{ field: "vessel", now: "GAMA" }]), save, mj(), "vessel")).toBe(
      'Someone else changed this master job meanwhile: Vessel is now "GAMA". Your Vessel ("BETA") was not saved. If it is still right, enter it again.',
    );
  });

  it("says a colleague's Load Type in the words of the freight mode, and that it is locked (MJ30-0326)", () => {
    const air = mj({ loadType: "", freightMode: "Air Freight" });
    const save = fieldSave(air, "loadType", "Consolidation", "", "Load Type");
    expect(notSaved(refused([{ field: "loadType", now: "Full Load" }]), save, air, "loadType")).toBe(
      'Someone else chose the Load Type meanwhile: it is "Single Shipment" and can\'t be changed any more. Your Load Type ("Consolidation") was not saved.',
    );
    expect(notSaved(refused([{ field: "loadType", now: "Full Load" }]), save, mj({ freightMode: "Sea Freight" }), "loadType")).toContain('it is "Full Load" and');
  });

  it("reads a cut-off with its time also when only the time was changed, and never says an id", () => {
    const cutOff = fieldSave(mj(), "closingDate", "2026-12-21 08:00", "2026-12-20 12:00", "Closing");
    expect(notSaved(refused([{ field: "closingTime", now: "16:00" }]), cutOff, mj(), "closingDate")).toContain('Closing is now "20.12.2026 16:00"');
    const party = partySave("shipper", { name: "Beta", customerId: null }, { name: "Alfa", customerId: "c1" }, "Shipper");
    expect(notSaved(refused([{ field: "shipperId", now: "c2" }]), party, mj(), "shipper")).toContain("Shipper is now another one");
    expect(colleaguesValues([{ field: "shipperId", now: "c2" }, { field: "vessel", now: "GAMA" }])).toEqual({ vessel: "GAMA" });
  });

  it("gives the server's reason for a Load Type it refuses, and puts the old one back", () => {
    const before = mj({ loadType: "" });
    const save = fieldSave(before, "loadType", "Full Load", "", "Load Type");
    const err = new APIError(400, { code: ErrCode.FailedPrecondition, message: "ABCU1234567 has no shipment", details: { unassignedContainers: ["ABCU1234567"] } });
    expect(notSaved(err, save, before, "loadType")).toBe("Saving the master job failed: ABCU1234567 has no shipment");
    expect(duplicateMasterBol(err)).toBeNull();
    expect(undone(mj({ loadType: "Full Load" }), before, save.data)).toEqual({ loadType: "" });
  });

  it("puts back only the fields that still show it", () => {
    expect(undone(mj({ vessel: "GAMA" }), mj(), { vessel: "BETA" })).toEqual({});
  });

  it("goes back over two failed saves to what was there before both", () => {
    const first = { before: mj(), data: { vessel: "BETA" } };
    const second = { before: mj({ vessel: "BETA" }), data: { vessel: "GAMA" } };
    // The first fails while the second shows; the second then goes back to ALFA, not to the BETA never saved.
    second.before = { ...second.before, ...undone(second.before, first.before, first.data) };
    expect(undone(mj({ vessel: "GAMA" }), second.before, second.data)).toEqual({ vessel: "ALFA" });
  });

  it("names the master job that has the Master B/L already", () => {
    const other = { id: "m2", mczNumber: "MCZ00000002" };
    expect(duplicateMasterBol(new APIError(400, { code: ErrCode.FailedPrecondition, message: "x", details: { duplicateMasterBol: other } }))).toEqual(other);
    expect(duplicateMasterBol(refused([]))).toBeNull();
    expect(duplicateMasterBol(new TypeError("Failed to fetch"))).toBeNull();
  });
});

describe("a party somebody changed meanwhile", () => {
  const save = partySave("shipper", { name: "Beta", customerId: "c2" }, { name: "Alfa", customerId: "c1" }, "Shipper");
  const said = (name?: string) => notSaved(refused([{ field: "shipperId", now: "", ...(name === undefined ? {} : { name }) }]), save, mj(), "shipper");
  it("is said by what it is now: emptied, a text of its own or another company (MJ31-0906)", () => {
    expect(said("")).toContain("Shipper is now empty.");
    expect(said("Gama")).toContain('Shipper is now "Gama".');
    // An older server names none.
    expect(said()).toContain("Shipper is now another one.");
  });
});

describe("a save whose answer was lost", () => {
  it("is told by what the master job has now (MJ31-3748)", () => {
    const before = mj();
    expect(wasSaved(mj({ vessel: "BETA" }), before, { vessel: " BETA " })).toBe(true);
    expect(wasSaved(mj(), before, { vessel: "BETA" })).toBe(false);
    expect(wasSaved(mj({ vessel: "GAMA" }), before, { vessel: "BETA" })).toBeNull();
    // As the server writes a figure, and an empty day.
    expect(wasSaved(mj({ totalVolumeCbm: "1500.5" }), before, { totalVolumeCbm: "1 500,5" })).toBe(true);
    expect(wasSaved(mj({ closingDate: null, closingTime: "" }), before, { closingDate: "", closingTime: "" } as never)).toBe(true);
  });
});

describe("a field copied onto the shipments", () => {
  const theirs = [{ jobNumber: "CZ1", leftBehind: true }, { jobNumber: "CZ2", leftBehind: false }];
  it("is closed over the shipments it changes: the vessel and the days of the box not over a Short-shipped one (MJ31-1074)", () => {
    expect(syncedLock("pod", theirs)).toContain("can change CZ1, CZ2");
    for (const field of ["vessel", "voyage", "estimatedDeparture", "estimatedArrival", "actualDeparture", "actualArrival"]) {
      expect(syncedLock(field, theirs)).toContain("can change CZ2");
      expect(syncedLock(field, theirs.slice(0, 1))).toBe("");
    }
    expect(syncedLock("closingDate", theirs.slice(0, 1))).toContain("can change CZ1");
    expect(syncedLock("vessel", [])).toBe("");
  });
});

describe("the days of a master job", () => {
  it("are warned about when the arrival is before the departure, whichever was typed", () => {
    const job = mj({ estimatedDeparture: "2026-12-24", estimatedArrival: "2026-12-30" });
    expect(dayWarning(job, "estimatedArrival", "2026-12-20")).toContain("ETA Estimated (20.12.2026) is before ETD Estimated (24.12.2026)");
    expect(dayWarning(job, "estimatedDeparture", "2027-01-02")).toContain("ETD Estimated (02.01.2027)");
    for (const day of ["2026-12-24", ""]) expect(dayWarning(job, "estimatedArrival", day)).toBe("");
    expect(dayWarning(job, "vessel", "X")).toBe("");
  });

  it("warn about an ATD before the Closing, as on a shipment", () => {
    expect(dayWarning(mj(), "actualDeparture", "2026-12-19")).toContain("before the cargo's Closing");
    expect(dayWarning(mj(), "actualDeparture", "2026-12-20")).toBe("");
  });
});

describe("the original B/L in hand for the whole master job", () => {
  it("is the last day, once every shipment not cancelled has one", () => {
    const a = { cancelled: false, originalsReceivedDate: "2026-12-10" };
    const b = { cancelled: false, telexReleaseReceivedDate: "2026-12-12" };
    expect(originalsInHand([a, b])).toBe("2026-12-12");
    expect(originalsInHand([a, { cancelled: false }])).toBe("");
    expect(originalsInHand([a, { cancelled: true }])).toBe("2026-12-10");
    expect(originalsInHand([{ cancelled: true }])).toBe("");
    expect(originalsInHand([])).toBe("");
  });
});
