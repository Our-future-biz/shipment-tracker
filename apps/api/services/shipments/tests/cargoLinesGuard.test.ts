import { describe, expect, it } from "vitest";
import { sameCargoItems, sameCargoLines, sameCommercialInvoices, sameContainers } from "../lib/cargoLinesGuard";
import type { CargoDimensionLine, CargoItemLine, ContainerLine } from "../interfaces/interfaces";

const line = (over: Partial<CargoDimensionLine> = {}): CargoDimensionLine => ({
  containerId: "c1",
  pieces: "4",
  lengthCm: "120",
  widthCm: "80",
  heightCm: "150",
  dimensionUnit: "cm",
  weightPerPcKg: "34",
  volumePerPcM3: "",
  packageType: "Pallet(s)",
  stackable: "",
  palletType: null,
  adrUn: null,
  adrClass: null,
  adrPackingGroup: null,
  adrLimitedQuantity: false,
  ...over,
});

// Mock test council Y10: a page's line save is held to the lines it started from.
describe("sameCargoLines", () => {
  it("finds the same lines however their numbers and ADR fields are written", () => {
    expect(sameCargoLines([line({ weightPerPcKg: "1,5", adrUn: "UN 1203", palletType: "epal" as never })], [line({ weightPerPcKg: "1.50", adrUn: "1203", palletType: "EPAL" as never })], 1)).toBe(true);
    // A typed volume beside all three sizes is not kept, so it is not compared.
    expect(sameCargoLines([line({ volumePerPcM3: "9" })], [line()], 1)).toBe(true);
    expect(sameCargoLines([], [], 0)).toBe(true);
  });

  it("finds an accepted remeasurement, a changed line, another order or another number of lines", () => {
    expect(sameCargoLines([line()], [line({ lengthCm: "140" })], 1)).toBe(false);
    expect(sameCargoLines([line()], [line({ adrUn: "1993" })], 1)).toBe(false);
    expect(sameCargoLines([line({ pieces: "1" }), line()], [line(), line({ pieces: "1" })], 1)).toBe(false);
    expect(sameCargoLines([line()], [line(), line()], 1)).toBe(false);
    expect(sameCargoLines([line({ lengthCm: "", volumePerPcM3: "0.5" })], [line({ lengthCm: "", volumePerPcM3: "0.6" })], 1)).toBe(false);
  });

  it("compares the containers only when there are several: with one every line is its", () => {
    expect(sameCargoLines([line({ containerId: null })], [line({ containerId: "c1" })], 1)).toBe(true);
    expect(sameCargoLines([line({ containerId: "c2" })], [line({ containerId: "c1" })], 2)).toBe(false);
  });
});

// Mock test 5566: two pages with the Description table open, the second save took the first one's row away.
describe("sameCargoItems", () => {
  const item = (over: Partial<CargoItemLine> = {}): CargoItemLine => ({
    containerId: "c1",
    cargoDescription: "Gears",
    hsCode: "84834021",
    pieces: "4",
    packageType: "Pallet(s)",
    grossWeight: "120",
    commercialInvoiceValue: "",
    currency: "EUR",
    ...over,
  });

  it("finds the same rows, and any row changed, added or moved", () => {
    expect(sameCargoItems([item({ cargoDescription: " Gears " })], [item()], 1)).toBe(true);
    expect(sameCargoItems([item()], [item({ cargoDescription: "Bearings" })], 1)).toBe(false);
    expect(sameCargoItems([item()], [item(), item({ cargoDescription: "Bearings" })], 1)).toBe(false);
    expect(sameCargoItems([item({ pieces: "1" }), item()], [item(), item({ pieces: "1" })], 1)).toBe(false);
  });

  it("compares the containers only when there are several", () => {
    expect(sameCargoItems([item({ containerId: null })], [item()], 1)).toBe(true);
    expect(sameCargoItems([item({ containerId: "c2" })], [item()], 2)).toBe(false);
  });
});

describe("sameCommercialInvoices", () => {
  const invoice = (over = {}) => ({ invoiceNumber: "INV-1", value: "100", currency: "EUR", ...over });

  it("finds the same invoices, and any changed, added, removed or moved", () => {
    expect(sameCommercialInvoices([], [])).toBe(true);
    expect(sameCommercialInvoices([invoice({ invoiceNumber: " INV-1 " })], [invoice()])).toBe(true);
    for (const over of [{ invoiceNumber: "INV-2" }, { value: "120" }, { currency: "USD" }]) expect(sameCommercialInvoices([invoice()], [invoice(over)])).toBe(false);
    expect(sameCommercialInvoices([], [invoice()])).toBe(false);
    expect(sameCommercialInvoices([invoice()], [])).toBe(false);
    const two = [invoice(), invoice({ invoiceNumber: "INV-2" })];
    expect(sameCommercialInvoices(two, [...two].reverse())).toBe(false);
  });
});

// Review: a Container Details page opened before an accepted remeasurement saved its old Pieces,
// Gross Weight and Volume back with a new seal.
describe("sameContainers", () => {
  const box = (over: Partial<ContainerLine> = {}): ContainerLine => ({
    id: "c1",
    containerNumber: "MSKU1234567",
    sealNumber: "S1",
    type: "40' HC",
    teu: "2",
    packages: "20",
    packageType: "Pallet(s)",
    grossWeight: "300",
    volume: "36",
    ...over,
  });

  it("finds the same containers however their numbers are written, the TEU left to the server", () => {
    expect(sameContainers([box({ containerNumber: "msku 123456-7", teu: "" })], [box()])).toBe(true);
    expect(sameContainers([box({ sealNumber: " S1 " })], [box()])).toBe(true);
    expect(sameContainers([], [])).toBe(true);
    // The order shown is not what is compared: the page lists a container added elsewhere last.
    expect(sameContainers([box(), box({ id: "c2" })], [box({ id: "c2" }), box()])).toBe(true);
  });

  it("finds an accepted remeasurement's figures, a changed seal, a container added or removed", () => {
    expect(sameContainers([box()], [box({ packages: "18", grossWeight: "250", volume: "34.65" })])).toBe(false);
    expect(sameContainers([box()], [box({ sealNumber: "S2" })])).toBe(false);
    expect(sameContainers([box()], [box(), box({ id: "c2" })])).toBe(false);
    expect(sameContainers([box(), box({ id: "c2" })], [box()])).toBe(false);
  });
});
