import { describe, expect, it } from "vitest";
import { buildCarrierPaperPdf } from "./carrierPaperPdf";
import { manifestLacks, manifestOf, manifestText, paperCells, paperText, shippingInstructionOf, typedKg, usualFreight, vgmKey, vgmListOf, type CarrierPapers } from "./carrierPapers";

const TODAY = "2026-12-30";
const day = (d: string) => d.split("-").reverse().join(".");

const shipment = (id: string, over: object = {}) => ({ id, jobNumber: `CZLCL${id}`, houseBolNumber: `H${id}`, shipper: "Alfa", consignee: "Beta", tradeDirection: "Export", incotermOrigin: "", incotermDestination: "CIF", typeOfPackages: "Pallets", cargoDescription: `Goods ${id}`, hsCode: "841370", deliveryAddress: "", ...over });
const row = (id: string, over: object = {}) =>
  ({ shipmentId: id, jobNumber: `CZLCL${id}`, colli: 10, weightKg: 1500, volumeCbm: 4, counted: true, loadState: null, dangerous: false, adr: [], notStackable: false, outOfGauge: false, temperatureControlled: false, weightMissing: false, volumeMissing: false, ...over }) as unknown as CarrierPapers["rows"][number];
const box = (containerNumber: string, shipmentIds: string[], over: object = {}) => ({ containerNumber, sealNumber: "S1", type: "40' HC", shipmentIds, parts: [], vgm: null, plannedVgmKg: null, ...over });

const papers = (over: Partial<Omit<CarrierPapers, "masterJob">> & { masterJob?: object } = {}): CarrierPapers =>
  ({
    containers: [box("MSKU1234565", ["1", "2"])],
    shipments: [shipment("1"), shipment("2")],
    rows: [row("1"), row("2")],
    warehouseRead: true,
    ...over,
    masterJob: {
      mczNumber: "MCZCONSOL00000001", masterBolNumber: "MSCU1", masterBolType: "Telex Release", bookingNumber: "B1", shippingLine: "MSC", serviceName: "", tradeDirection: "Export", freightMode: "Sea Freight",
      incotermOrigin: "", incotermDestination: "CIF", shipper: "CTO\nHlavní 1, Praha", consignee: "Agent Ltd", vessel: "MSC ANNA", voyage: "445W", pol: "Hamburg", pod: "Shanghai", hub: "", destination: "",
      estimatedDeparture: "2027-01-12", closingDate: null, vgmClosing: "2027-01-08", vgmClosingTime: "12:00", siClosing: null, siClosingTime: "", ...over.masterJob,
    },
  }) as CarrierPapers;
const FULL = { notify: "Same as consignee", freight: "Prepaid" };

describe("the shipping instruction", () => {
  it("has a row per container with what is in it, names no house, and lacks nothing when all is filled in", () => {
    const { paper, missing } = shippingInstructionOf(papers({ containers: [box("MSKU1234565", ["1"]), box("TCLU1234568", ["2"])] }), FULL, TODAY, day);
    expect(missing).toEqual([]);
    expect(paper.rows[0]).toEqual(["MSKU1234565", "S1", "40' HC", 10, "Pallets", "Goods 1", "841370", "", 1500, 4]);
    expect(paper.total).toEqual(["Total", "", "", 20, "", "", "", "", 3000, 8]);
    expect(paperText(paper)).not.toMatch(/CZLCL|Alfa|Beta/);
    expect(usualFreight(papers())).toBe("Prepaid");
    expect(usualFreight(papers({ masterJob: { incotermDestination: "" } }))).toBe("");
  });

  it("names everything missing, each shipment once, and a vessel known only by its week", () => {
    const { missing } = shippingInstructionOf(
      papers({
        masterJob: { bookingNumber: "", shipper: " ", vessel: "WEEK 2", voyage: "", masterBolType: "" },
        containers: [box("", ["1"], { sealNumber: "" })],
        shipments: [shipment("1", { hsCode: "", cargoDescription: "" }), shipment("2", { hsCode: "" })],
        rows: [row("1", { weightKg: 0 }), row("2")],
      }),
      { notify: "", freight: "" },
      TODAY,
      day,
    );
    expect(missing).toEqual(["Booking number", "Shipper", "Notify party", "B/L type", "Prepaid or collect", "Vessel", "Voyage", "Number of container 1", "On no container: CZLCL2", "Seal of container 1", "Weight: CZLCL1", "Cargo description: CZLCL1", "HS code: CZLCL1, CZLCL2"]);
    expect(shippingInstructionOf(papers({ containers: [], rows: [] }), FULL, TODAY, day).missing).toEqual(["Containers", "Cargo: no shipment in the box"]);
  });

  it("counts a shipment on two containers by each one's part, and leaves out a cancelled and a Short-shipped one", () => {
    const { paper, missing } = shippingInstructionOf(
      papers({
        containers: [box("MSKU1234565", ["1"], { parts: [{ shipmentId: "1", colli: 4, weightKg: 600, volumeCbm: 1.5 }] }), box("TCLU1234568", ["1", "2", "3"], { parts: [{ shipmentId: "1", colli: 6, weightKg: 900, volumeCbm: 2.5 }] })],
        shipments: [shipment("1"), shipment("2"), shipment("3")],
        rows: [row("1"), row("2", { counted: false }), row("3", { loadState: "short_shipped" })],
      }),
      FULL,
      TODAY,
      day,
    );
    expect(paper.rows.map((r) => [r[3], r[8], r[9]])).toEqual([[4, 600, 1.5], [6, 900, 2.5]]);
    expect(missing).toEqual([]);
  });

  it("is written as text, as a file for Excel and as a PDF of as many pages as it needs", () => {
    const { paper } = shippingInstructionOf(papers(), FULL, TODAY, day);
    const text = paperText(paper);
    expect(text).toContain("Shipping instruction MCZCONSOL00000001\n\nShipper: CTO\nHlavní 1, Praha\nConsignee: Agent Ltd");
    expect(text).toContain("Gross weight (kg): 3000");
    expect(paperCells({ ...paper, rows: [["x", 1500.5]] }).at(-1)).toEqual(["x", "1500,5"]);
    expect(buildCarrierPaperPdf(paper).getNumberOfPages()).toBe(1);
    expect(buildCarrierPaperPdf({ ...paper, rows: Array.from({ length: 60 }, () => paper.rows[0]!) }).getNumberOfPages()).toBeGreaterThan(1);
    expect(buildCarrierPaperPdf({ ...paper, rows: [["", "", "", 1, "", "word ".repeat(3000), "", "", 1, 1]] }).getNumberOfPages()).toBe(2);
  });
});

describe("the VGM list", () => {
  const typed = { kg: {}, method: "Method 1 (weighed)", person: "Eva" };
  const sent = { kg: 24350, by: "Eva", at: "", differs: false, nowKg: 24350 };

  it("takes the warehouse's weight until another is typed", () => {
    const p = papers({ containers: [box("MSKU1234565", ["1", "2"], { vgm: sent })] });
    expect(vgmListOf(p, typed, TODAY, day)).toMatchObject({ missing: [], paper: { rows: [["MSKU1234565", "S1", "40' HC", 24350]] } });
    expect(vgmListOf(p, { ...typed, kg: { MSKU1234565: "24 400,5" } }, TODAY, day).paper.rows[0]![3]).toBe(24400.5);
    expect(vgmListOf(p, { ...typed, kg: { MSKU1234565: "" } }, TODAY, day).missing).toEqual(["VGM of MSKU1234565"]);
    expect([typedKg("abc"), typedKg("0"), typedKg(" 24 350 ")]).toEqual([null, null, 24350]);
  });

  it("keeps a typed weight with its container when a colleague takes the first one off the list", () => {
    const [first, second, unnumbered] = [box("MSKU1234565", ["1"]), box("TCLU7654320", ["2"]), box("", [])];
    const kg = { [vgmKey(first, 0)]: "24000", [vgmKey(second, 1)]: "25000", [vgmKey(unnumbered, 2)]: "26000" };
    const weights = (...containers: (typeof first)[]) => vgmListOf(papers({ containers }), { ...typed, kg }, TODAY, day).paper.rows.map((r) => r[3]);
    expect(weights(first, second, unnumbered)).toEqual([24000, 25000, 26000]);
    expect(weights(second)).toEqual([25000]);
  });

  it("says when a weight cannot be right, or the warehouse has weighed another since", () => {
    const p = (vgm: object) => papers({ containers: [box("MSKU1234565", ["1", "2"], { vgm: { ...sent, ...vgm } })] });
    expect(vgmListOf(p({ kg: 2900 }), typed, TODAY, day).missing).toEqual(["VGM of MSKU1234565: 2900 kg is not more than its cargo alone (3000 kg)"]);
    const since = (nowKg: number | null, kg = {}) => vgmListOf(p({ differs: true, nowKg }), { ...typed, kg }, TODAY, day).missing;
    expect(since(24600)).toEqual(["VGM of MSKU1234565: the warehouse weighs 24600 kg now, since it was sent"]);
    expect(since(null)[0]).toContain("weighs another figure now");
    // Typed over it too, until what is typed is what the warehouse weighs.
    expect([since(24600, { MSKU1234565: "24500" }).length, since(24600, { MSKU1234565: "24600" }).length]).toEqual([1, 0]);
    expect(vgmListOf(papers(), { kg: {}, method: "", person: " " }, TODAY, day).missing).toEqual(["VGM of MSKU1234565", "Method", "Authorised person"]);
  });
});

describe("the cargo manifest", () => {
  it("is one list per container under the master job's number, and names what each shipment lacks", () => {
    const p = papers({ containers: [box("MSKU1234565", ["1"])], shipments: [shipment("1", { hsCode: "" }), shipment("2")] });
    const lists = manifestOf(p, TODAY, day);
    expect(lists.map((l) => l.title)).toEqual(["Manifest MCZCONSOL00000001 — MSKU1234565", "Manifest MCZCONSOL00000001 — not on a container yet"]);
    expect(manifestLacks(p, lists)).toEqual(["On no container: CZLCL2", "CZLCL1 (HS code)"]);
    expect(manifestText(lists)).toContain("Shipment: CZLCL1\nHouse B/L: H1\nShipper: Alfa");
  });
});

describe("the VGM of a container planned before it had a number", () => {
  it("is taken from the plan while the warehouse sent none, and a typed one goes over both", () => {
    const list = (over: object, kg = {}) => vgmListOf(papers({ containers: [box("MSKU1234565", ["1"], over)] }), { kg, method: "Method 1 (weighed)", person: "Eva" }, TODAY, day).paper.rows[0]![3];
    const vgm = { kg: 24000, by: "Eva", at: "", differs: false, nowKg: 24000 };
    expect([list({ plannedVgmKg: 24350 }), list({ plannedVgmKg: 24350, vgm }), list({ plannedVgmKg: 24350, vgm }, { MSKU1234565: "23 900" }), list({})]).toEqual([24350, 24000, 23900, ""]);
  });
});
