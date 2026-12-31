import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { cargoChanged, cargoWrite, changeNoteProblem, changeRefusal, changeWords } from "../lib/coLoadingAgentChange";
import { boxCorrectionsWords } from "../lib/coLoadingAgentQueue";
import { checkBooking, checkChangedCargo, NO_MORE, packageLines } from "../lib/coLoadingBooking";

// A handling agent changes or cancels a booking we accepted, and says more of a new one (Council Outlay 18, step 8).

const pallets = { pieces: 4, packageType: "Pallet(s)", lengthCm: 120, widthCm: 80, heightCm: 100, notStackable: true };
const freight = { type: "revenue" as const, what: "Freight", amount: 100, currency: "EUR" };
const was = { colli: 4, weightKg: 1200, volumeCbm: 5, packages: [], charges: [freight] };
type Own = Parameters<typeof cargoWrite>[0];
const own = (more: object = {}) => ({ pcs: "4", totalWeightTons: "1.2", totalVolumeCbm: "5", cargoDimensions: [], containers: [], ...more }) as unknown as Own;

describe("a change of an accepted booking", () => {
  it("is none when nothing is different, whatever the order of the amounts", () => {
    const two = { ...was, charges: [freight, { ...freight, what: "THC" }] };
    expect(cargoChanged(two, { ...two, charges: [...two.charges].reverse() })).toBe(false);
    expect(cargoChanged(was, { ...was, packages: [pallets] })).toBe(true);
    expect(cargoChanged(was, { ...was, charges: [{ ...freight, amount: 101 }] })).toBe(true);
  });

  it("is told by its figures, and never by its money", () => {
    const words = changeWords(was, { ...was, colli: 6, weightKg: 1300.5, charges: [{ ...freight, amount: 777 }] });
    expect(words).toBe("6 colli (was 4), 1,300.5 kg (was 1,200), other amounts");
  });

  it("needs a reason for a cancellation only", () => {
    expect(changeNoteProblem("cancel", " ")).toMatch(/why/);
    expect(changeNoteProblem("change", "")).toBeNull();
    expect(changeNoteProblem("change", "x".repeat(301))).toMatch(/300/);
  });

  it("is too late once the box left, unless the cargo was left behind, or the shipment is cancelled", () => {
    expect(changeRefusal({ cancelled: false }, null)).toBeNull();
    expect(changeRefusal({ cancelled: false }, { stage: "closed", loadState: "loaded" })).toBeNull();
    expect(changeRefusal({ cancelled: false }, { stage: "departed", loadState: "loaded" })).toMatch(/has left/);
    expect(changeRefusal({ cancelled: false }, { stage: "departed", loadState: "short_shipped" })).toBeNull();
    expect(changeRefusal({ cancelled: true }, null)).toMatch(/cancelled/);
  });
});

describe("what accepting writes into Cargo Details", () => {
  it("is the new totals, and the packages as its lines", () => {
    expect(cargoWrite(own(), was, { ...was, colli: 6, weightKg: 1300 })).toEqual({ how: "write", data: { pcs: "6", totalWeightTons: "1.3", totalVolumeCbm: "5" } });
    const written = cargoWrite(own(), was, { ...was, volumeCbm: 3.84, packages: [pallets] });
    expect(written).toMatchObject({ how: "write", data: { cargoDimensions: [{ pieces: "4", lengthCm: "120", packageType: "Pallet(s)" }] } });
  });

  it("replaces the lines the booking made, keeping their dangerous goods", () => {
    const booked = { ...was, volumeCbm: 3.84, packages: [pallets] };
    const lines = packageLines([pallets]).map((l) => ({ ...l, adrUn: "1263", adrClass: "3", adrPackingGroup: "II" }));
    const written = cargoWrite(own({ totalVolumeCbm: "3.84", cargoDimensions: lines }), booked, { ...booked, colli: 5, volumeCbm: 4.8, packages: [{ ...pallets, pieces: 5 }] });
    expect(written).toMatchObject({ how: "write", data: { pcs: "5", cargoDimensions: [{ pieces: "5", adrUn: "1263", adrClass: "3", adrPackingGroup: "II" }] } });
  });

  it("is left to our people where they entered lines of their own, until those say the new figures", () => {
    const line = { ...packageLines([pallets])[0]!, weightPerPcKg: "300" };
    const mine = (pieces: string) => own({ cargoDimensions: [{ ...line, pieces }] });
    expect(cargoWrite(mine("4"), was, { ...was, colli: 5, weightKg: 1500, volumeCbm: 4.8 })).toEqual({ how: "by_hand" });
    expect(cargoWrite(mine("5"), was, { ...was, colli: 5, weightKg: 1500, volumeCbm: 4.8 })).toEqual({ how: "none" });
  });

  it("is nothing when only the amounts change", () => {
    expect(cargoWrite(own({ pcs: "9" }), was, { ...was, charges: [] })).toEqual({ how: "none" });
  });
});

describe("the fuller booking", () => {
  const input = { shipper: "Tools", consignee: "Trade", reference: "", cargoDescription: "", colli: 4, weightKg: 1200, volumeCbm: 9, dangerous: false, adrUn: "", adrClass: "", adrProperName: "", adrPackingGroup: "", charges: [] };
  const check = (more: object, over: object = {}, named = false) => checkBooking("nominated", { ...input, ...over, more: { ...NO_MORE, ...more } } as Parameters<typeof checkBooking>[1], named);

  it("works the volume out from packages with every size, and refuses pieces that are not the colli", () => {
    expect(check({ packages: [pallets] })).toMatchObject({ fields: { volumeCbm: 3.84 } });
    expect(check({ packages: [{ ...pallets, pieces: 3 }] })).toMatchObject({ error: expect.stringContaining("3 pieces") });
    expect(check({ packages: [{ ...pallets, heightCm: null }] })).toHaveProperty("error");
    expect(check({ packages: [{ ...pallets, lengthCm: null, widthCm: null, heightCm: null }] })).toMatchObject({ fields: { volumeCbm: 9 } });
  });

  it("takes a day that exists and a known Incoterm; an older page says nothing more", () => {
    expect(check({ readyOn: "2027-02-30" })).toHaveProperty("error");
    expect(check({ incoterm: "XYZ" })).toHaveProperty("error");
    expect(check({ readyOn: "2027-02-28", incoterm: "fob", remark: " Fragile " })).toMatchObject({ fields: { more: { readyOn: "2027-02-28", incoterm: "FOB", remark: "Fragile" } } });
    expect(checkBooking("nominated", input as Parameters<typeof checkBooking>[1], false)).toMatchObject({ fields: { more: NO_MORE } });
  });

  it("keeps only the remark of one that names our own shipment", () => {
    expect(check({ incoterm: "FOB", notifyParty: "X", remark: "Call first" }, {}, true)).toMatchObject({ fields: { more: { ...NO_MORE, remark: "Call first" } } });
  });

  it("checks changed figures the same way", () => {
    expect(checkChangedCargo("routed", { ...was, charges: [] })).toHaveProperty("error");
    expect(checkChangedCargo("routed", was)).toEqual({ cargo: was });
    expect(checkChangedCargo("nominated", { ...was, colli: 0 })).toHaveProperty("error");
  });
});

it("says what we corrected on a proposed box, and nothing when it is as proposed", () => {
  const box = { vessel: "MSC Anna", voyage: "1W", pol: "Shanghai", pod: "Hamburg", hub: "Praha", containerType: "40' HC", containerCount: 1, cutoffDate: null, departureDate: "2027-01-10" };
  expect(boxCorrectionsWords(box, box)).toBe("");
  expect(boxCorrectionsWords(box, { ...box, containerCount: 2, departureDate: "2027-01-12" })).toBe("number of containers 2 (was 1), departure 12.01.2027 (was 10.01.2027)");
});
