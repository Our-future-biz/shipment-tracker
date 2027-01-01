import { describe, expect, it } from "vitest";
import {
  agreedHouseValues,
  boxFactsOf,
  boxFactsTakenBack,
  withWholeVessel,
  containersFromHouses,
  containerDifferences,
  formerContainerNumbers,
  isLoadTypeChange,
  houseContainerLines,
  keptCargo,
  linkedHouseData,
  withoutBoxFacts,
  withoutOwnDaysTimes,
  syncedShipmentData,
} from "../lib/masterJobSync";
import { houseCargo } from "../lib/cargoProjection";
import { freightTons } from "../lib/freightTons";
import type { ContainerLine } from "../interfaces/interfaces";

const line = (containerNumber: string, extra: Partial<ContainerLine> = {}): ContainerLine => ({
  containerNumber,
  sealNumber: "",
  type: "",
  teu: "",
  packages: "",
  packageType: "",
  grossWeight: "",
  volume: "",
  ...extra,
});

describe("the vessel, voyage and days of a master job", () => {
  // Fault 1 of MJ31: the ETD and ETA went on both ways between a Short-shipped shipment and the box it was not in.
  it("have the planned days with the actual ones: kept from one left behind, given back with the box, taken back where they are the box's", () => {
    const box = { vessel: "", voyage: "", estimatedDeparture: "2026-12-28", estimatedArrival: "2027-01-25", actualDeparture: "2026-12-29", actualArrival: null };
    expect(withoutBoxFacts({ ...box, etaWarehouse: "2027-01-28", pod: "DEHAM" })).toEqual({ etaWarehouse: "2027-01-28", pod: "DEHAM" });
    expect(boxFactsOf(box, {})).toEqual({ estimatedDeparture: "2026-12-28", estimatedArrival: "2027-01-25", actualDeparture: "2026-12-29" });
    expect(boxFactsTakenBack(box, { ...box, estimatedArrival: "2027-02-15" })).toEqual({ estimatedDeparture: null, actualDeparture: null });
  });

  it("are given back whole: the vessel with its voyage, even an empty one of another ship, and only the days it has", () => {
    const left = { vessel: "MSC BELLA", voyage: "1E" };
    expect(boxFactsOf({ vessel: "MSC ANNA", voyage: "451W", actualDeparture: "2026-11-10", actualArrival: null }, left)).toEqual({ vessel: "MSC ANNA", voyage: "451W", actualDeparture: "2026-11-10" });
    expect(boxFactsOf({ vessel: "MSC ANNA", voyage: "" }, left)).toEqual({ vessel: "MSC ANNA", voyage: "" });
    expect(boxFactsOf({ vessel: "", voyage: "", actualDeparture: null, actualArrival: null }, left)).toEqual({});
    // The voyage it has is one of that very ship.
    expect(boxFactsOf({ vessel: "MSC ANNA", voyage: "" }, { vessel: "Msc  Anna ", voyage: "451W" })).toEqual({ vessel: "MSC ANNA" });
    expect(boxFactsOf({ vessel: "MSC ANNA", voyage: "" }, { vessel: "", voyage: "451W" })).toEqual({ vessel: "MSC ANNA" });
  });

  it("are taken back from one that did not sail in the box: what it still holds of them, never its own", () => {
    const left = { vessel: "MSC ANNA", voyage: "451W", actualDeparture: "2026-11-10", actualArrival: null };
    expect(boxFactsTakenBack(left, left)).toEqual({ vessel: "", voyage: "", actualDeparture: null });
    expect(boxFactsTakenBack({ ...left, actualArrival: "2026-12-01" }, { ...left, actualArrival: "2026-12-01" })).toEqual({ vessel: "", voyage: "", actualDeparture: null, actualArrival: null });
    // Of another ship, or another voyage of the same one: its own, with days of its own.
    expect(boxFactsTakenBack(left, { vessel: "RT Own", voyage: "451W", actualDeparture: "2026-11-12", actualArrival: null })).toEqual({});
    expect(boxFactsTakenBack(left, { vessel: "MSC ANNA", voyage: "9X", actualDeparture: "2026-11-10", actualArrival: null })).toEqual({ actualDeparture: null });
    // A voyage is of its vessel: it goes with it where the master job has none, and alone where the shipment names no vessel.
    expect(boxFactsTakenBack({ vessel: "MSC ANNA", voyage: "" }, { vessel: "MSC ANNA", voyage: "451W" })).toEqual({ vessel: "", voyage: "" });
    expect(boxFactsTakenBack(left, { vessel: "", voyage: "451W" })).toEqual({ voyage: "" });
    // Nothing on either side is nothing the box gave.
    expect(boxFactsTakenBack({ vessel: "", voyage: "", actualDeparture: null }, { vessel: "", voyage: "", actualDeparture: null })).toEqual({});
  });

  it("never leave a shipment one ship's vessel with another ship's voyage", () => {
    const masterJob = { vessel: "MSC BELLA", voyage: "1000Y", actualDeparture: null, actualArrival: null };
    const house = { vessel: "RT Own", voyage: "1E", actualDeparture: null, actualArrival: null };
    expect(withWholeVessel({ vessel: "MSC BELLA" }, masterJob, house)).toEqual({ vessel: "MSC BELLA", voyage: "1000Y" });
    expect(withWholeVessel({ voyage: "1000Y" }, masterJob, house)).toEqual({ vessel: "MSC BELLA", voyage: "1000Y" });
    // The other one is right already, or not part of the save at all.
    expect(withWholeVessel({ vessel: "MSC BELLA" }, masterJob, { ...house, voyage: "1000Y" })).toEqual({ vessel: "MSC BELLA" });
    expect(withWholeVessel({ pod: "DEHAM" }, masterJob, house)).toEqual({ pod: "DEHAM" });
  });

  it("a new vessel blanks the old one's voyage where the master job has none; the same vessel leaves it", () => {
    const masterJob = { vessel: "", voyage: "" };
    const house = { vessel: "RT Own", voyage: "1E" };
    expect(withWholeVessel({ vessel: "MSC BELLA" }, masterJob, house)).toEqual({ vessel: "MSC BELLA", voyage: "" });
    expect(withWholeVessel({ vessel: "RT Own" }, masterJob, house)).toEqual({ vessel: "RT Own" });
  });

  it("the same ship written otherwise, one given to a shipment that names none, or a vessel cleared leaves the voyage", () => {
    const masterJob = { vessel: "", voyage: "" };
    const kept = (vessel: string, was: string | null) => expect(withWholeVessel({ vessel }, masterJob, { vessel: was, voyage: "451W" })).toEqual({ vessel });
    kept("MSC ANNA", "MSC Anna");
    kept("MSC ANNA", " Msc   Anna ");
    kept("MSC Žofie", "MSC ZOFIE");
    kept("MSC ANNA", "");
    kept("MSC ANNA", null);
    kept("", "MSC ANNA");
  });
});

describe("a time cleared alone on the master job", () => {
  const masterJob = { closingDate: "2026-12-30", closingTime: "14:00" };
  const cleared = syncedShipmentData(masterJob, { closingTime: "", pod: "DEHAM" });

  it("is cleared on a shipment of the same day, and on one with no day, but not where the day is the shipment's own", () => {
    expect(withoutOwnDaysTimes(cleared, masterJob, { closingDate: "2026-12-30", closingTime: "14:00" })).toEqual({ closingTime: "", pod: "DEHAM" });
    expect(withoutOwnDaysTimes(cleared, masterJob, { closingDate: null, closingTime: "10:00" })).toEqual({ closingTime: "", pod: "DEHAM" });
    expect(withoutOwnDaysTimes(cleared, masterJob, { closingDate: "2026-12-28", closingTime: "10:00" })).toEqual({ pod: "DEHAM" });
  });

  it("goes with its day where the save clears or moves that too", () => {
    // The page sends the day as it was with the cleared time: the shipment's own day stays as well.
    const withDay = syncedShipmentData(masterJob, { closingDate: "2026-12-30", closingTime: "" });
    expect(withoutOwnDaysTimes(withDay, masterJob, { closingDate: "2026-12-28", closingTime: "10:00" })).toEqual({});
    expect(withoutOwnDaysTimes(withDay, masterJob, { closingDate: "2026-12-30", closingTime: "14:00" })).toEqual({ closingDate: "2026-12-30", closingTime: "" });
    // Another day is the shipments' too.
    const moved = syncedShipmentData(masterJob, { closingDate: "2026-12-31", closingTime: "" });
    expect(withoutOwnDaysTimes(moved, masterJob, { closingDate: "2026-12-28", closingTime: "10:00" })).toEqual({ closingDate: "2026-12-31", closingTime: "" });
    const both = syncedShipmentData(masterJob, { closingDate: null, closingTime: "" });
    expect(withoutOwnDaysTimes(both, masterJob, { closingDate: "2026-12-28", closingTime: "10:00" })).toEqual({ closingDate: null, closingTime: "" });
    const timed = syncedShipmentData(masterJob, { closingTime: "16:00" });
    expect(withoutOwnDaysTimes(timed, masterJob, { closingDate: "2026-12-28", closingTime: "10:00" })).toEqual({ closingDate: "2026-12-30", closingTime: "16:00" });
  });
});

describe("syncedShipmentData", () => {
  const masterJob = { vessel: "MSC ANNA", voyage: "", pol: "CNSHA", shipper: "ACME", estimatedDeparture: null };

  it("copies only filled-in synced fields when a shipment is linked", () => {
    expect(syncedShipmentData(masterJob)).toEqual({ vessel: "MSC ANNA", pol: "CNSHA" });
  });

  it("copies the booking confirmation's booking number, closings and release reference", () => {
    expect(
      syncedShipmentData({
        bookingNumber: "BK1",
        closingDate: "2026-11-19",
        vgmClosing: "2026-11-18",
        siClosing: "2026-11-17",
        releaseReference: "REL1",
      }),
    ).toEqual({
      bookingNumber: "BK1",
      closingDate: "2026-11-19",
      vgmClosing: "2026-11-18",
      siClosing: "2026-11-17",
      releaseReference: "REL1",
    });
  });

  it("copies the HUB onto a linked shipment, and a cleared HUB clears it", () => {
    expect(syncedShipmentData({ hub: "Prague (CZPRG)" })).toEqual({ hub: "Prague (CZPRG)" });
    expect(syncedShipmentData({ hub: "" })).toEqual({});
    expect(syncedShipmentData({ hub: "Prague (CZPRG)" }, { hub: "" })).toEqual({ hub: "" });
  });

  it("never copies master-job-only fields", () => {
    expect(syncedShipmentData(masterJob)).not.toHaveProperty("shipper");
    expect(syncedShipmentData(masterJob, { shipper: "X", destination: "Y" })).toEqual({});
  });

  it("writes every synced field of a save, blanks included", () => {
    const had = { ...masterJob, voyage: "451W", estimatedDeparture: "2026-11-20" };
    expect(syncedShipmentData(had, { voyage: "", estimatedDeparture: null, vessel: "MSC ANNA" })).toEqual({
      voyage: "",
      estimatedDeparture: null,
      vessel: "MSC ANNA",
    });
  });

  it("clears nothing on the shipments with a blank the master job had already (MJ31-4104)", () => {
    expect(syncedShipmentData({ loadType: "", hub: null }, { loadType: "", hub: "", vessel: "MSC ANNA" })).toEqual({ vessel: "MSC ANNA" });
    expect(syncedShipmentData({ closingDate: null, closingTime: "" }, { closingDate: null, closingTime: "" })).toEqual({});
    // The blank time still goes with the day saved beside it.
    expect(syncedShipmentData({ closingDate: null, closingTime: "" }, { closingDate: "2026-12-30", closingTime: "" })).toEqual({ closingDate: "2026-12-30", closingTime: "" });
  });
});

describe("houseContainerLines", () => {
  const mbl = [
    { containerNumber: "MSKU1234567", sealNumber: "S1", type: "40' HC", shipmentIds: ["a", "b"] },
    { containerNumber: "TGHU7654321", sealNumber: "S2", type: "20' GP", shipmentIds: ["b"] },
  ];

  it("gives a house the containers assigned to it", () => {
    expect(houseContainerLines("a", [], mbl)).toEqual([
      line("MSKU1234567", { id: expect.any(String) as never, sealNumber: "S1", type: "40' HC" }),
    ]);
  });

  it("keeps the house row id and cargo figures of a matching container", () => {
    const house = [line("msku 1234567", { id: "c1", packages: "10", sealNumber: "OLD" })];
    expect(houseContainerLines("a", house, mbl)).toEqual([
      line("MSKU1234567", { id: "c1", packages: "10", sealNumber: "S1", type: "40' HC" }),
    ]);
  });

  it("drops a container the master job gave the house and assigns to it no more, keeps the house's own ones", () => {
    const house = [line("TGHU7654321", { id: "c2" }), line("ABCU1111111", { id: "own" })];
    const before = [{ ...mbl[1]!, shipmentIds: ["a", "b"] }];
    expect(houseContainerLines("a", house, mbl, before)).toEqual([
      line("MSKU1234567", { id: expect.any(String) as never, sealNumber: "S1", type: "40' HC" }),
      line("ABCU1111111", { id: "own" }),
    ]);
  });

  it("keeps the house's own container with its seal and figures when the master job lists it unassigned (DR fault 7)", () => {
    const own = line("TGHU7654321", { id: "c2", sealNumber: "HS9", packages: "12", grossWeight: "3400", volume: "18.5" });
    expect(houseContainerLines("a", [own], mbl)).toEqual([line("MSKU1234567", { id: expect.any(String) as never, sealNumber: "S1", type: "40' HC" }), own]);
    // Nothing assigned at all: nothing of the house changes.
    expect(houseContainerLines("c", [own], mbl)).toBeNull();
    // The same through a save of the list, where it was unassigned before too.
    expect(houseContainerLines("c", [own], mbl, mbl)).toBeNull();
  });

  it("a seal or type the master job never had leaves the house's own; one cleared there is cleared", () => {
    const house = [line("MSKU1234567", { id: "c1", sealNumber: "HS1", type: "40' HC" })];
    const blank = [{ containerNumber: "MSKU1234567", sealNumber: "", type: "", shipmentIds: ["a"] }];
    expect(houseContainerLines("a", house, blank)).toBeNull();
    expect(houseContainerLines("a", house, blank, [{ ...blank[0]!, sealNumber: "HS1" }])).toEqual([{ ...house[0], sealNumber: "" }]);
  });

  it("leaves a container the save did not change as the shipment has it, and one taken off there off (MJ30-1113)", () => {
    const given = [{ containerNumber: "MSKU1234567", sealNumber: "S1", type: "40' HC", shipmentIds: ["a"] }];
    const corrected = [line("MSKU1234567", { id: "c1", sealNumber: "S1-OK", type: "40' HC" })];
    const added = { containerNumber: "TGHU7654321", sealNumber: "S2", type: "20' GP", shipmentIds: ["a"] };
    expect(houseContainerLines("a", corrected, given, given)).toBeNull();
    expect(houseContainerLines("a", corrected, [...given, added], given)).toEqual([corrected[0], expect.objectContaining({ containerNumber: "TGHU7654321" })]);
    expect(houseContainerLines("a", [], given, given)).toBeNull();
    // Only the type was changed: the seal put right on the shipment stays.
    expect(houseContainerLines("a", corrected, [{ ...given[0]!, type: "45' HC" }], given)).toEqual([{ ...corrected[0], type: "45' HC" }]);
  });

  it("gives a corrected number to the same row, a new container a row of its own", () => {
    const given = [{ containerNumber: "MSKU1234560", sealNumber: "", type: "", shipmentIds: ["a"] }];
    const next = [{ ...given[0]!, containerNumber: "MSKU1234565" }];
    const house = [line("MSKU1234560", { id: "c1", grossWeight: "3400", sealNumber: "HS1" })];
    expect(houseContainerLines("a", house, next, given, new Map([["MSKU1234565", "MSKU1234560"]]))).toEqual([{ ...house[0], containerNumber: "MSKU1234565" }]);
    const [other] = houseContainerLines("a", house, next, given)!;
    expect(other).toMatchObject({ containerNumber: "MSKU1234565", grossWeight: "" });
    expect(other!.id).not.toBe("c1");
  });

  it("gives a corrected number to the house's own row of the old one, without keeping that row beside it", () => {
    // The master job listed the old number without the house, which had a row of its own for it.
    const given = [{ containerNumber: "MSKU1234560", sealNumber: "", type: "", shipmentIds: [] }];
    const next = [{ ...given[0]!, containerNumber: "MSKU1234565", shipmentIds: ["a"] }];
    const house = [line("MSKU1234560", { id: "c1", packages: "10", grossWeight: "3400" }), line("ABCU1111111", { id: "own" })];
    expect(houseContainerLines("a", house, next, given, new Map([["MSKU1234565", "MSKU1234560"]]))).toEqual([
      { ...house[0], containerNumber: "MSKU1234565" },
      house[1],
    ]);
  });

  describe("a number corrected on the shipment (SH31-1822)", () => {
    const given = [{ containerNumber: "TESU4000006", sealNumber: "S1", type: "40' HC", shipmentIds: ["a"] }];
    const row = line("TESU4000011", { id: "c1", sealNumber: "S1", type: "40' HC", packages: "12", grossWeight: "3400" });
    const former = formerContainerNumbers([JSON.stringify([{ ...row, containerNumber: "tesu 400000-6" }])]);
    const sync = (house: ReturnType<typeof line>[], next: Partial<(typeof given)[number]>, renamed = new Map<string, string>(), was = former) =>
      houseContainerLines("a", house, [{ ...given[0]!, ...next }], given, renamed, was);

    it("is the same container: it takes the new seal or type and keeps its number and cargo", () => {
      expect(sync([row], { sealNumber: "S7" })).toEqual([{ ...row, sealNumber: "S7" }]);
      expect(sync([{ ...row, sealNumber: "HS" }], { type: "20' DC" })).toEqual([{ ...row, sealNumber: "HS", type: "20' DC" }]);
      expect(sync([row], {})).toBeNull();
    });

    it("takes the number when the master job corrects it too, and one emptied on the shipment comes back", () => {
      expect(sync([row], { containerNumber: "TESU4000027" }, new Map([["TESU4000027", "TESU4000006"]]))).toEqual([{ ...row, containerNumber: "TESU4000027" }]);
      expect(sync([{ ...row, containerNumber: "" }], { sealNumber: "S7" })).toEqual([{ ...row, containerNumber: "TESU4000006", sealNumber: "S7" }]);
    });

    it("is not taken of another container of the shipment, nor of one the master job lists itself", () => {
      const own = line("ABCU1111111", { id: "own" });
      expect(sync([own], { sealNumber: "S7" })).toEqual([expect.objectContaining({ containerNumber: "TESU4000006", sealNumber: "S7" }), own]);
      const listed = [{ ...given[0]!, sealNumber: "S7" }, { containerNumber: "TESU4000011", sealNumber: "X", type: "", shipmentIds: [] }];
      // The old number was given back beside it at the master job's next save (S-05f).
      expect(houseContainerLines("a", [row], listed, given, new Map(), former)).toBeNull();
    });

    it("is read from the history, past an entry that cannot be read", () => {
      expect(formerContainerNumbers([null, "{", '"x"', JSON.stringify([{ id: "c1", containerNumber: "" }])]).size).toBe(0);
      expect([...former]).toEqual([["c1", new Set(["TESU4000006"])]]);
    });
  });

  describe("what a shipment has otherwise than its master job (SH31-1809)", () => {
    const given = [{ containerNumber: "TESU4000006", sealNumber: "S1", type: "40' HC", shipmentIds: ["a"] }];
    const row = line("TESU4000006", { id: "c1", sealNumber: "S1", type: "40' HC" });
    const differences = (house: ReturnType<typeof line>[], former = new Map<string, Set<string>>(), master = given) => containerDifferences({ id: "a", jobNumber: "CZ1" }, house, master, former);

    it("is nothing for the same container, one not given to it, and a value the master job does not have", () => {
      expect(differences([row, line("ABCU1111111", { id: "own" })])).toEqual([]);
      expect(differences([], undefined, [{ ...given[0]!, shipmentIds: ["b"] }])).toEqual([]);
      expect(differences([row], undefined, [{ ...given[0]!, sealNumber: "" }])).toEqual([]);
      // The dry box by its old name is the same type (MJ31-1239).
      expect(differences([{ ...row, type: "20' DC" }], undefined, [{ ...given[0]!, type: "20' GP" }])).toEqual([]);
    });

    it("is another seal or type, and a container taken off", () => {
      expect(differences([{ ...row, sealNumber: "S2", type: "" }])).toMatchObject([
        { containerNumber: "TESU4000006", jobNumber: "CZ1", removed: false, changes: [{ field: "sealNumber", onMasterJob: "S1", onShipment: "S2" }, { field: "type", onShipment: "" }] },
      ]);
      expect(differences([line("ABCU1111111", { id: "own" })])).toMatchObject([{ containerNumber: "TESU4000006", removed: true, changes: [] }]);
    });

    it("knows a number corrected on the shipment by the numbers the row had", () => {
      const former = new Map([["c1", new Set(["TESU4000006"])]]);
      expect(differences([{ ...row, containerNumber: "TESU4000011" }], former)).toMatchObject([
        { removed: false, changes: [{ field: "containerNumber", onMasterJob: "TESU4000006", onShipment: "TESU4000011" }] },
      ]);
    });
  });

  it("leaves a house alone when the master job has nothing for it", () => {
    expect(houseContainerLines("c", [line("ABCU1111111")], mbl)).toBeNull();
    expect(houseContainerLines("c", [], [])).toBeNull();
  });
});

describe("a time and its day (MJ30-0957)", () => {
  const saved = { closingDate: "2026-12-20", closingTime: "14:00" };
  it("go together: a time saved alone takes the master job's day along, and none is written without a day", () => {
    expect(syncedShipmentData(saved, { closingTime: "14:00" })).toEqual({ closingDate: "2026-12-20", closingTime: "14:00" });
    expect(syncedShipmentData(saved, { closingTime: "" })).toEqual({ closingTime: "" });
    // The day cleared takes its time with it.
    expect(syncedShipmentData(saved, { closingDate: null, closingTime: "14:00" })).toEqual({ closingDate: null, closingTime: "" });
  });
  it("leave the shipment's own day and time alone until the master job has a day", () => {
    expect(syncedShipmentData({ closingDate: null }, { closingTime: "14:00" })).toEqual({});
    expect(syncedShipmentData({ closingDate: null, closingTime: "14:00" }, { closingTime: "" })).toEqual({});
    // At linking too.
    expect(syncedShipmentData({ closingDate: null, closingTime: "14:00", pol: "CNSHA" })).toEqual({ pol: "CNSHA" });
  });
  it("a day set after its time takes the time along (I-2)", () => {
    const timed = { closingDate: null, closingTime: "14:00" };
    expect(syncedShipmentData(timed, { closingDate: "2026-12-30" })).toEqual({ closingDate: "2026-12-30", closingTime: "14:00" });
    expect(syncedShipmentData(timed, { closingDate: "2026-12-30", closingTime: "" })).toEqual({ closingDate: "2026-12-30", closingTime: "" });
    // A day that only moves leaves the shipments' times as they are.
    expect(syncedShipmentData(saved, { closingDate: "2026-12-21" })).toEqual({ closingDate: "2026-12-21" });
  });
});

describe("what a shipment left behind keeps to itself", () => {
  // MJ32: a later closing of the master job was written over the closings typed for the ship it goes with now.
  it("is its closings with their hours too: kept, given back with the box, taken back where they are the box's", () => {
    const box = { siClosing: "2026-12-31", siClosingTime: "12:00", closingDate: "2027-01-02", closingTime: "" };
    expect(withoutBoxFacts({ ...box, bookingNumber: "B1" })).toEqual({ bookingNumber: "B1" });
    expect(boxFactsOf(box, {})).toEqual({ siClosing: "2026-12-31", siClosingTime: "12:00", closingDate: "2027-01-02" });
    expect(boxFactsTakenBack(box, { ...box, closingDate: "2027-01-13", closingTime: "10:00" })).toEqual({ siClosing: null, siClosingTime: "" });
  });

  it("is its vessel, voyage, ETD, ETA, ATD and ATA; its ports are not", () => {
    expect(withoutBoxFacts({ vessel: "A", voyage: "1", actualDeparture: "d", actualArrival: "a", pol: "CNSHA", estimatedArrival: "e" })).toEqual({ pol: "CNSHA" });
  });
});

describe("keptCargo", () => {
  type Stored = { pcs: string; typeOfPackages: string; totalWeightTons: string | null; totalVolumeCbm: string | null };
  const none: Stored = { pcs: "", typeOfPackages: "", totalWeightTons: null, totalVolumeCbm: null };
  const box = line("MSKU1234565", { id: "c1", packages: "12", packageType: "Pallets", grossWeight: "3400", volume: "18.5" });
  const dim = { pieces: "10", weightPerPcKg: "200", lengthCm: "", widthCm: "", heightCm: "", volumePerPcM3: "0.4", stackable: "", packageType: "" };
  const assigned = (containerNumber: string) => [{ containerNumber, sealNumber: "", type: "40' HC", shipmentIds: ["a"] }];

  /** A shipment on a master job with this container, and off it: as masterJob.service writes it. */
  const on = (s: { stored: Stored; lines: ContainerLine[] }, number: string, figures: Partial<ContainerLine> = {}) => ({
    ...s,
    lines: (houseContainerLines("a", s.lines, assigned(number)) ?? s.lines).map((l) => (l.containerNumber === number ? { ...l, ...figures } : l)),
  });
  const off = (s: { stored: Stored; lines: ContainerLine[] }, number: string, items: never[] = [], dims: (typeof dim)[] = []) => {
    const kept = keptCargo(s.lines, houseContainerLines("a", s.lines, [], assigned(number))!, items, dims);
    return { stored: { ...s.stored, ...kept.figures }, lines: kept.lines };
  };
  const shown = (s: { stored: Stored; lines: ContainerLine[] }, items: never[] = [], dims: (typeof dim)[] = []) => {
    const c = houseCargo(s.stored, s.lines, items, dims);
    return [c.pieces, c.weightKg, c.volumeM3];
  };
  const wm = (s: { stored: Stored; lines: ContainerLine[] }) => freightTons([], s.stored, s.lines).freightTon;

  it("keeps the figures shown last, over older ones, off and on twice (I-1)", () => {
    const first = off(on({ stored: none, lines: [] }, "MSKU1234565", { packages: "10", grossWeight: "2500", volume: "4.125" }), "MSKU1234565");
    expect({ ...first, shown: shown(first) }).toEqual({ stored: { ...none, pcs: "10", totalWeightTons: "2.5", totalVolumeCbm: "4.125" }, lines: [], shown: ["10", "2,500", "4.13"] });
    const again = on(first, "TGHU7654329", { packages: "15", grossWeight: "3000", volume: "6" });
    // The split goes by the container's figure while it says one, as the screen does.
    expect([shown(again), wm(again)]).toEqual([["15", "3,000", "6"], 6]);
    const second = off(again, "TGHU7654329");
    expect([second.lines, shown(second), wm(second)]).toEqual([[], ["15", "3,000", "6"], 6]);
    // The next one's container says nothing yet: the figure is still the shipment's.
    const third = on(second, "CMAU2222220");
    expect([shown(third), wm(third)]).toEqual([["15", "3,000", "6"], 6]);
  });

  it("goes over figures typed on the shipment itself, and leaves those the container has none of", () => {
    const typed = { ...none, pcs: "5", totalWeightTons: "0.5", totalVolumeCbm: "1" };
    expect(off(on({ stored: typed, lines: [] }, "MSKU1234565", { packages: "8", grossWeight: "800", volume: "2" }), "MSKU1234565").stored).toMatchObject({ pcs: "8", totalWeightTons: "0.8", totalVolumeCbm: "2" });
    expect(off(on({ stored: typed, lines: [] }, "MSKU1234565", { volume: "2" }), "MSKU1234565").stored).toEqual({ ...typed, totalVolumeCbm: "2" });
  });

  it("counts a container of its own and the master job's once, off and on twice", () => {
    const own = line("CMAU2222220", { id: "own", packages: "3", grossWeight: "300", volume: "1" });
    const with8 = on({ stored: { ...none, pcs: "5" }, lines: [own] }, "MSKU1234565", { packages: "8", packageType: "Pallets", grossWeight: "800", volume: "2" });
    const left = off(with8, "MSKU1234565");
    expect([shown(left), wm(left)]).toEqual([["11", "1,100", "3"], 3]);
    expect(left.lines).toEqual([own, line("", { id: expect.any(String) as never, packages: "8", packageType: "Pallets", grossWeight: "800", volume: "2" })]);
    expect(left.stored).toEqual({ pcs: "11", typeOfPackages: "Pallets", totalWeightTons: "1.1", totalVolumeCbm: "3" });
    // The next master job's container takes the cargo over: nothing counts twice.
    const next = on(left, "TGHU7654329");
    expect(next.lines.map((l) => [l.containerNumber, l.packages])).toEqual([["TGHU7654329", "8"], ["CMAU2222220", "3"]]);
    expect(shown(off(next, "TGHU7654329"))).toEqual(["11", "1,100", "3"]);
  });

  it("keeps what the containers said beside dimension lines that say less", () => {
    const boxed = { stored: none, lines: [box] };
    const left = off(boxed, "MSKU1234565", [], [dim]);
    expect(shown(boxed, [], [dim])).toEqual(["12", "3,400", "18.5"]);
    expect(shown(left, [], [dim])).toEqual(["12", "3,400", "18.5"]);
    // The stored figures are not shown beside dimension lines, so they stay as they are.
    expect(left.stored).toEqual({ ...none, typeOfPackages: "Pallets" });
  });

  it("adds up several containers, and gives their cargo to one that comes in their place", () => {
    const second = { ...box, id: "c2", containerNumber: "TGHU7654329", packages: "3", grossWeight: "100", volume: "1.5" };
    expect(keptCargo([box, second], [], [], [])).toEqual({ figures: { pcs: "15", typeOfPackages: "Pallets", totalWeightTons: "3.5", totalVolumeCbm: "20" }, lines: [] });
    const fresh = line("CMAU2222220", { id: "new" });
    expect(keptCargo([box, second], [second, fresh], [], []).lines).toEqual([second, { ...fresh, packages: "12", packageType: "Pallets", grossWeight: "3400", volume: "18.5" }]);
  });

  // MJ31 fault 32: the only container's figures stayed in the shipment's totals, and the new one's fields were blank.
  it("gives them to the one that comes in the only one's place too, for its cargo lines as well", () => {
    const fresh = line("CMAU2222220", { id: "new" });
    const filled = { ...fresh, packages: "12", packageType: "Pallets", grossWeight: "3400", volume: "18.5" };
    expect(keptCargo([box], [fresh], [], [])).toEqual({ figures: {}, lines: [filled], into: "new" });
    // Its dimension lines go with it, though they said less than the container did.
    expect(keptCargo([box], [fresh], [], [dim])).toEqual({ figures: {}, lines: [filled], into: "new" });
    // One with figures of its own takes nothing: what went is kept beside it.
    const own = { ...fresh, packages: "2" };
    const kept = keptCargo([box], [own], [], []);
    expect(kept.into).toBeUndefined();
    expect(shown({ stored: none, lines: kept.lines })).toEqual(["14", "3,400", "18.5"]);
  });

  it("changes nothing its other lines still say", () => {
    const item = { pieces: "12", packageType: "Pallets", grossWeight: "3400", hsCode: "", cargoDescription: "" };
    expect(keptCargo([box], [], [item as never], [])).toEqual({ figures: { totalVolumeCbm: "18.5" }, lines: [] });
    expect(keptCargo([box], [box], [], [])).toEqual({ figures: {}, lines: [box] });
  });
});

describe("containersFromHouses", () => {
  it("lists each container once, assigned to every house that carries it", () => {
    expect(
      containersFromHouses([
        { shipmentId: "a", containerNumber: "msku 1234567", sealNumber: "", type: "40' HC" },
        { shipmentId: "b", containerNumber: "MSKU1234567", sealNumber: "S1", type: "" },
        { shipmentId: "b", containerNumber: "TGHU7654321", sealNumber: "S2", type: "20' GP" },
      ]),
    ).toEqual([
      { containerNumber: "MSKU1234567", sealNumber: "S1", type: "40' HC", shipmentIds: ["a", "b"] },
      { containerNumber: "TGHU7654321", sealNumber: "S2", type: "20' GP", shipmentIds: ["b"] },
    ]);
  });

  it("leaves out containers without a number", () => {
    expect(containersFromHouses([{ shipmentId: "a", containerNumber: " ", sealNumber: "S", type: "20' GP" }])).toEqual([]);
  });
});

describe("isLoadTypeChange", () => {
  it("allows choosing a load type once", () => {
    expect(isLoadTypeChange("", "Full Load")).toBe(false);
    expect(isLoadTypeChange("Full Load", "Full Load")).toBe(false);
    expect(isLoadTypeChange("Full Load", undefined)).toBe(false);
  });

  it("refuses switching or clearing a chosen one", () => {
    expect(isLoadTypeChange("Full Load", "Consolidation")).toBe(true);
    expect(isLoadTypeChange("Consolidation", "")).toBe(true);
  });
});

// A master job made from houses starts with what they all agree on (User Council O10, owner's answer Q6).
describe("agreedHouseValues", () => {
  const house = (over: Record<string, unknown> = {}) => ({
    jobNumber: "CZLCL00000089",
    customer: "Alfa s.r.o.",
    freightMode: "Sea Freight",
    tradeDirection: "Import",
    loadType: "Consolidation",
    pol: "CNNGB",
    pod: "DEHAM",
    vessel: "MSC ANNA",
    voyage: "",
    estimatedDeparture: "2026-11-24",
    estimatedArrival: null,
    closingDate: "2026-11-20",
    closingTime: "12:00",
    ...over,
  });

  it("takes each field the houses all have filled in alike, and leaves out one they differ on or leave empty", () => {
    expect(agreedHouseValues([house(), house({ jobNumber: "CZLCL00000090", vessel: "MSC BELLA" })])).toEqual({
      freightMode: "Sea Freight",
      tradeDirection: "Import",
      loadType: "Consolidation",
      pol: "CNNGB",
      pod: "DEHAM",
      estimatedDeparture: "2026-11-24",
      closingDate: "2026-11-20",
      closingTime: "12:00",
    });
  });

  it("leaves out a field one house has empty, so linking writes nothing over the others", () => {
    expect(agreedHouseValues([house(), house({ pol: "" }), house({ pol: null })])).not.toHaveProperty("pol");
  });

  it("takes only the master job's own fields: no customer, no job number", () => {
    const values = agreedHouseValues([house()]);
    expect(values).not.toHaveProperty("customer");
    expect(values).not.toHaveProperty("jobNumber");
    expect(values).toMatchObject({ vessel: "MSC ANNA", freightMode: "Sea Freight" });
  });

  it("takes a time only with its date", () => {
    const values = agreedHouseValues([house(), house({ closingDate: "2026-11-21" })]);
    expect(values).not.toHaveProperty("closingDate");
    expect(values).not.toHaveProperty("closingTime");
  });

  it("is nothing for no houses", () => {
    expect(agreedHouseValues([])).toEqual({});
  });

  it("never takes the Master B/L: houses agreeing on one carry another master job's (step 3 review M3)", () => {
    const values = agreedHouseValues([house({ masterBolNumber: "MEDU1234567", masterBolType: "OBL" }), house({ masterBolNumber: "MEDU1234567", masterBolType: "OBL" })]);
    expect(values).not.toHaveProperty("masterBolNumber");
    expect(values).not.toHaveProperty("masterBolType");
    // So linking them writes no Master B/L onto them either.
    expect(syncedShipmentData(values)).not.toHaveProperty("masterBolNumber");
  });

  it("agrees on a port by its code, with the text of the house written last (step 3 review, minor 2)", () => {
    const older = house({ pol: "Shanghai Hongqiao International Apt (CNSHA)", pod: "Hamburg (DEHAM)", updatedAt: new Date("2026-10-01T08:00:00Z") });
    const newer = house({ pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", updatedAt: new Date("2026-11-19T08:00:00Z") });
    expect(agreedHouseValues([older, newer])).toMatchObject({ pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)" });
    expect(agreedHouseValues([newer, older])).toMatchObject({ pol: "Shanghai (CNSHA)" });
    // Another code is another port; text without a code compares as it is.
    expect(agreedHouseValues([older, house({ pol: "Ningbo (CNNGB)" })])).not.toHaveProperty("pol");
    expect(agreedHouseValues([house({ pol: "Shanghai" }), house({ pol: "Shanghai (CNSHA)" })])).not.toHaveProperty("pol");
    // Only places compare by a code: other text must match exactly.
    expect(agreedHouseValues([house({ vessel: "MSC ANNA (CNSHA)" }), house({ vessel: "MSC BELLA (CNSHA)" })])).not.toHaveProperty("vessel");
  });

  it("keeps a port's named text where one house has the bare code (Shipments review)", () => {
    const older = house({ pol: "Shanghai (CNSHA)", pod: "DEHAM", updatedAt: new Date("2026-10-01T08:00:00Z") });
    const newer = house({ pol: "CNSHA", pod: "Hamburg (DEHAM)", updatedAt: new Date("2026-11-19T08:00:00Z") });
    expect(agreedHouseValues([older, newer])).toMatchObject({ pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)" });
    expect(agreedHouseValues([house({ pol: "CNSHA" }), house({ pol: "CNSHA" })])).toMatchObject({ pol: "CNSHA" });
  });

  it("links houses agreeing on a port by its code, one by the bare code, without rewriting either", () => {
    const older = house({ pol: "Shanghai (CNSHA)", pod: "DEHAM", updatedAt: new Date("2026-10-01T08:00:00Z") });
    const newer = house({ pol: "CNSHA", pod: "Hamburg (DEHAM)", updatedAt: new Date("2026-11-19T08:00:00Z") });
    const synced = syncedShipmentData(agreedHouseValues([older, newer]));
    for (const h of [older, newer]) {
      const onLink = linkedHouseData(synced, h);
      expect(onLink).not.toHaveProperty("pol");
      expect(onLink).not.toHaveProperty("pod");
    }
  });

  it("writes onto a linked house only what it has already", () => {
    const houses = [house(), house({ vessel: "MSC BELLA", estimatedDeparture: null })];
    const onLink = syncedShipmentData(agreedHouseValues(houses));
    expect(Object.keys(onLink).length).toBeGreaterThan(0);
    for (const h of houses) for (const [key, value] of Object.entries(onLink)) expect((h as Record<string, unknown>)[key]).toBe(value);
  });
});

// Mock council S4-7: linking a house never rewrites the text of a place it has by the same code.
describe("linkedHouseData", () => {
  it("keeps a house's place text that has the master job's code", () => {
    const synced = { pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", vessel: "MSC ANNA" };
    const house = { pol: "Shanghai Hongqiao International Apt (CNSHA)", pod: "" };
    expect(linkedHouseData(synced, house)).toEqual({ pod: "Hamburg (DEHAM)", vessel: "MSC ANNA" });
  });

  it("keeps a house's place written as the bare code of the master job's, and the other way round", () => {
    expect(linkedHouseData({ pol: "Shanghai (CNSHA)", vessel: "MSC ANNA" }, { pol: "CNSHA" })).toEqual({ vessel: "MSC ANNA" });
    expect(linkedHouseData({ pod: "DEHAM" }, { pod: "Hamburg (DEHAM)" })).toEqual({});
    // A bare code of another port is another port.
    expect(linkedHouseData({ pol: "Shanghai (CNSHA)" }, { pol: "CNNGB" })).toEqual({ pol: "Shanghai (CNSHA)" });
  });

  it("still writes a place of another code, and a text with no code", () => {
    const synced = { pol: "Ningbo (CNNGB)", pod: "Bremerhaven" };
    const house = { pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)" };
    expect(linkedHouseData(synced, house)).toEqual(synced);
  });

  it("leaves the values it was given as they were", () => {
    const synced = { pol: "Shanghai (CNSHA)" };
    linkedHouseData(synced, { pol: "Shanghai Hongqiao International Apt (CNSHA)" });
    expect(synced).toEqual({ pol: "Shanghai (CNSHA)" });
  });
});
