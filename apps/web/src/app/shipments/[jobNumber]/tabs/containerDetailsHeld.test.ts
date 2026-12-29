import { describe, expect, it } from "vitest";
import type { ContainerLine } from "@/lib/cargo";
import { containerCountText, containersToSave, containersTyped, heldContainers, numberProblems } from "./ContainerDetailsTab";

// Review: a Container Details page opened before an accepted remeasurement (the only container 20 pcs
// / 300 kg then, 18 / 250 / 34.65 since) kept its rows while a seal was typed, and the seal's save
// wrote 20 / 300 back. Its saves are held to the containers its rows were drawn from - never to
// fresher ones it did not show, which its old rows would pass.

const box = (packages: string, grossWeight: string): ContainerLine => ({
  id: "c1",
  containerNumber: "MSKU1234567",
  sealNumber: "",
  type: "40' HC",
  teu: "2",
  packages,
  packageType: "Pallet(s)",
  grossWeight,
  volume: "",
});
const drawn = [box("20", "300")];
const accepted = [box("18", "250")];

describe("heldContainers", () => {
  it("keeps the containers drawn while the rows are not drawn again (a row open)", () => {
    expect(heldContainers(drawn, accepted, { redraw: false })).toBe(drawn);
  });

  it("takes the server's containers once the rows are drawn from them", () => {
    expect(heldContainers(drawn, accepted, { redraw: true })).toBe(accepted);
  });
});

describe("containerCountText", () => {
  const empty: ContainerLine = { ...box("", ""), id: "new", containerNumber: "", type: "", packageType: "" };

  it("does not count the empty row kept to type into (SH30-0463, SH30-0645)", () => {
    expect(containerCountText([empty], new Set())).toBe("0 containers");
    expect(containerCountText([box("20", "300"), empty], new Set(["c1"]))).toBe("1 container");
  });

  it("counts a row as soon as something is in it, and a saved one also when emptied", () => {
    expect(containerCountText([{ ...empty, type: "40' HC" }], new Set())).toBe("1 container");
    expect(containerCountText([box("20", "300"), empty], new Set(["c1", "new"]))).toBe("2 containers");
  });

  it("does not count the cargo alone that a shipment taken off a master job kept", () => {
    const kept: ContainerLine = { ...empty, packages: "8", packageType: "Pallet(s)", grossWeight: "800", volume: "2" };
    expect(containerCountText([box("20", "300"), kept], new Set(["c1", "new"]))).toBe("1 container");
  });
});

// Shipments faults of 28 Dec 2026, no. 12: a seal typed while another row's number was not finished was never saved.
describe("containersToSave", () => {
  const saved = box("20", "300");
  const ids = new Set(["c1"]);
  const started: ContainerLine = { ...box("", ""), id: "new", containerNumber: "TESU10", type: "", packageType: "" };

  it("sends the other rows while a new row's number is not finished", () => {
    const sealed = { ...saved, sealNumber: "S-111" };
    expect(containersToSave([sealed, started], [saved], ids)).toEqual([sealed]);
  });

  it("sends a saved row whose number is being changed with the number it had", () => {
    expect(containersToSave([{ ...saved, containerNumber: "MSKU12", sealNumber: "S-111" }], [saved], ids)).toEqual([{ ...saved, sealNumber: "S-111" }]);
  });

  it("sends the new row once its number is finished, never an empty one, and a saved row also when emptied", () => {
    const done = { ...started, containerNumber: "TESU1000002" };
    const empty = { ...started, containerNumber: "" };
    expect(containersToSave([saved, done, { ...empty, id: "e" }], [saved], ids)).toEqual([saved, done]);
    expect(containersToSave([{ ...empty, id: "c1" }], [saved], ids)).toHaveLength(1);
  });
});

// A seal typed and its field not left was lost on a reload and on the browser's Back, unsaid.
describe("containersTyped", () => {
  const saved = box("20", "300");
  const empty: ContainerLine = { ...box("", ""), id: "new", containerNumber: "", type: "", packageType: "" };

  it("is false for the rows as drawn, the empty row to type into included", () => {
    expect(containersTyped([{ ...saved }, empty], [saved])).toBe(false);
    expect(containersTyped([empty], [])).toBe(false);
  });

  it("does not take a figure the server works out itself for typing", () => {
    expect(containersTyped([{ ...saved, teu: "" }], [{ ...saved, teu: "2" }])).toBe(false);
  });

  it("is true once a field differs, also emptied, and for a new row with something in it", () => {
    expect(containersTyped([{ ...saved, sealNumber: "SEAL77" }], [saved])).toBe(true);
    expect(containersTyped([{ ...saved, grossWeight: "" }], [saved])).toBe(true);
    expect(containersTyped([saved, { ...empty, sealNumber: "SEAL77" }], [saved])).toBe(true);
  });
});

// SH31-1636: the same number typed again was saved, and its TEU counted twice; a master job refuses it.
describe("a container number another row has", () => {
  const saved = box("20", "300");
  const ids = new Set(["c1"]);
  const again: ContainerLine = { ...box("", ""), id: "new", packageType: "" };

  it("is said of the row typed, not of the one that had it, and holds back only that row", () => {
    const rows = [again, { ...saved, sealNumber: "S-1" }];
    expect([...numberProblems(rows, [saved])]).toEqual([[again, "Container MSKU1234567 is listed twice"]]);
    expect(containersToSave(rows, [saved], ids)).toEqual([rows[1]]);
  });

  it("is said of the second of two new ones, and leaves a saved row its last number", () => {
    const other = { ...again, id: "new2" };
    expect([...numberProblems([again, other], []).keys()]).toEqual([other]);
    const second = { ...saved, id: "c2", containerNumber: "TESU1000002" };
    const changed = { ...second, containerNumber: "MSKU1234567", sealNumber: "S-2" };
    expect(containersToSave([saved, changed], [saved, second], new Set(["c1", "c2"]))).toEqual([saved, { ...changed, containerNumber: "TESU1000002" }]);
  });

  it("is left alone on a job saved with it twice, and free again once the other row gave it up", () => {
    const twin = { ...saved, id: "c2" };
    expect(numberProblems([saved, twin], [saved, twin]).size).toBe(0);
    expect(numberProblems([{ ...saved, containerNumber: "TESU1000002" }, again], [saved]).size).toBe(0);
  });
});
