import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { freightTermsOf, listFailedWords, listUnready, loadListCells, loadListFileName, loadListMarks, loadListOf, manifestCells, manifestMissingOf, manifestNotReady, manifestsOf, saleIncotermOf } from "./loadList";
import { buildLoadListPdf } from "./loadListPdf";

type BoxRow = interfaces.BoxUtilizationRow;

const sailing = { vessel: "MSC Anna", voyage: "445W", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC", containerCount: 2, cutoffDate: "2026-12-03", departureDate: null };
const row = (more: Partial<BoxRow> = {}): BoxRow => ({
  shipmentId: "s1",
  jobNumber: "CZLCL00000002",
  customer: "Alfa",
  status: "active",
  counted: true,
  colli: 12,
  weightKg: 1950,
  volumeCbm: 9.08,
  freightTons: 9.08,
  weightMissing: false,
  volumeMissing: false,
  weightSharePct: 7,
  volumeSharePct: 14,
  notStackable: false,
  dangerous: false,
  adr: [],
  outOfGauge: false,
  temperatureControlled: false,
  odd: null,
  implausible: false,
  ...more,
});
const job = (id: string, more = {}) => ({ id, jobNumber: "", houseBolNumber: "HBL123", shipper: "Shanghai  Tools\nCo.", consignee: "Alfa s.r.o.", typeOfPackages: "Pallets", cargoDescription: "Hand tools", deliveryAddress: "Praha 9", ...more });
const day = (d: string) => d.split("-").reverse().join(".");

describe("a sailing's load list (Council Outlay 14, A8)", () => {
  const list = loadListOf(
    sailing,
    "Import from Shanghai",
    [job("s1"), job("s2", { houseBolNumber: null, deliveryAddress: "" })],
    [row({ shipmentId: "s2", jobNumber: "CZLCL00000009", colli: 3, weightKg: 400.5, volumeCbm: 1.25, dangerous: true, adr: ["UN 1263 · class 3"], notStackable: true }), row(), row({ shipmentId: "s3", jobNumber: "CZLCL00000001", counted: false })],
    "2026-11-24",
    day,
  );

  it("heads it with the sailing's facts, and no money anywhere", () => {
    expect(list.title).toBe("Load list MSC Anna 445W");
    expect(list.facts).toEqual([
      ["Service", "Import from Shanghai"],
      ["Vessel / voyage", "MSC Anna 445W"],
      ["Port of Loading", "Shanghai (CNSHA)"],
      ["Port of Discharge", "Hamburg (DEHAM)"],
      ["HUB", "Praha (CZPRG)"],
      ["Containers", "2 × 40' HC"],
      ["Cut-off", "03.12.2026"],
      ["Departure", "—"],
    ]);
    expect(JSON.stringify(list)).not.toMatch(/profit|cost|selling|EUR|CZK/i);
  });

  it("names the packages of the dimensions where the shipment names none (MJ32-5793)", () => {
    const packages = (s: object, r: object) => loadListOf(sailing, "", [job("s1", s)], [row(r)], "2026-11-24", day).rows.map((l) => l.packages);
    expect(packages({ typeOfPackages: "" }, { packages: "Cartons" })).toEqual(["Cartons"]);
    expect(packages({}, { packages: "Cartons" })).toEqual(["Pallets"]);
  });

  it("lists the counted shipments by job number with the box's own figures, and leaves a cancelled one off", () => {
    expect(list.rows.map((r) => [r.no, r.jobNumber, r.colli, r.weightKg, r.volumeCbm])).toEqual([
      [1, "CZLCL00000002", 12, 1950, 9.08],
      [2, "CZLCL00000009", 3, 400.5, 1.25],
    ]);
    expect(list.rows[0]).toMatchObject({ houseBol: "HBL123", shipper: "Shanghai Tools Co.", consignee: "Alfa s.r.o.", packages: "Pallets", cargo: "Hand tools", delivery: "Praha 9", marks: [] });
    expect(list.rows[1]).toMatchObject({ houseBol: "", delivery: "", marks: ["DG UN 1263 · class 3", "Not stackable"] });
    expect(list.totals).toEqual({ shipments: 2, colli: 15, weightKg: 2350.5, volumeCbm: 10.33 });
    expect(list.cancelled).toBe(1);
  });

  it("marks what the stuffing must know of", () => {
    expect(loadListMarks(row({ dangerous: true, outOfGauge: true, temperatureControlled: true, weightMissing: true, volumeMissing: true }))).toEqual(["DG", "Out of gauge", "Temperature controlled", "Weight missing", "Volume missing"]);
  });

  it("writes itself as rows of cells for a spreadsheet, numbers plain", () => {
    const cells = loadListCells(list);
    expect(cells[0]).toEqual(["Load list MSC Anna 445W"]);
    expect(cells[9]).toEqual(["Made on", "24.11.2026"]);
    expect(cells[11]).toEqual(["No.", "Shipment", "House B/L", "Shipper", "Consignee", "Colli", "Packages", "Weight (kg)", "Volume (cbm)", "Cargo", "HS code", "Freight", "Marks", "Delivery"]);
    expect(cells[13]).toEqual(["2", "CZLCL00000009", "", "Shanghai Tools Co.", "Alfa s.r.o.", "3", "Pallets", "400,5", "1,25", "Hand tools", "", "", "DG UN 1263 · class 3; Not stackable", ""]);
    // As many cells as there are headings.
    expect(cells[14]).toEqual(["", "Total: 2 shipments", "", "", "", "15", "", "2350,5", "10,33", "", "", "", "", ""]);
    expect(cells[14]).toHaveLength(cells[11]!.length);
    expect(cells[15]).toEqual(["", "1 cancelled, not on the list"]);
    expect(cells).toHaveLength(16);
  });

  it("leaves a shipment marked Short-shipped off the list and its totals, and names it under them (Owl Council 2, L1)", () => {
    const rows = [row({ shipmentId: "a", jobNumber: "CZLCL00000002", colli: 12, weightKg: 1950, volumeCbm: 9.08, loadState: "loaded" }), row({ shipmentId: "b", jobNumber: "CZLCL00000009", colli: 3, weightKg: 400.5, volumeCbm: 1.25, loadState: "short_shipped" }), row({ shipmentId: "c", jobNumber: "CZLCL00000011", colli: 1, weightKg: 10, volumeCbm: 0.1 })];
    const left = loadListOf({ vessel: "MSC Anna", voyage: "445W", pol: "", pod: "", hub: "", containerType: "40' HC", containerCount: 1, cutoffDate: null, departureDate: null }, "Import from Shanghai", [], rows, "2026-11-26");
    expect(left.rows.map((r) => [r.no, r.jobNumber])).toEqual([[1, "CZLCL00000002"], [2, "CZLCL00000011"]]);
    expect(left.totals).toEqual({ shipments: 2, colli: 13, weightKg: 1960, volumeCbm: 9.18 });
    expect(left.shortShipped).toEqual(["CZLCL00000009"]);
    expect(loadListCells(left).at(-1)).toEqual(["", "Short-shipped, not on the list: CZLCL00000009"]);
    // Measured by a handling agent, it stands on the paper as declared.
    const measured = row({ colli: 9, weightKg: 1700, volumeCbm: 9, declared: { colli: 12, weightKg: 1950, volumeCbm: 9.08, weightMissing: false, volumeMissing: false } });
    expect(loadListOf({ vessel: "", voyage: "", pol: "", pod: "", hub: "", containerType: "40' HC", containerCount: 1, cutoffDate: null, departureDate: null }, "", [], [measured], "2026-11-26").totals).toMatchObject({ colli: 12, weightKg: 1950, volumeCbm: 9.08 });
    // None left behind: nothing is said of it.
    expect(list.shortShipped).toEqual([]);
  });

  it("names its file plainly", () => {
    expect(loadListFileName("Load list MSC Anna 445W")).toBe("Load list MSC Anna 445W");
    expect(loadListFileName("Load list Žofie/2")).toBe("Load list Zofie 2");
  });
});

describe("the load list as a PDF", () => {
  it("is made for an empty box and for one long enough to run over pages", () => {
    const empty = loadListOf(sailing, "Import from Shanghai", [], [], "2026-11-24");
    expect(buildLoadListPdf(empty).getNumberOfPages()).toBe(1);
    const many = Array.from({ length: 80 }, (_, i) => row({ shipmentId: `s${i}`, jobNumber: `CZLCL${String(i).padStart(8, "0")}`, dangerous: i % 9 === 0, adr: i % 9 === 0 ? ["UN 1263 · class 3"] : [] }));
    const long = loadListOf(sailing, "Import from Shanghai", many.map((r) => job(r.shipmentId, { cargoDescription: "Žluťoučký kůň: hand tools, spare parts and a long description that wraps" })), many, "2026-11-24");
    const doc = buildLoadListPdf(long);
    expect(doc.getNumberOfPages()).toBeGreaterThan(2);
    expect(doc.output("arraybuffer").byteLength).toBeGreaterThan(5000);
  });
});

// Owl Council 2, L12 / C8: the load list was not yet a manifest.
describe("the manifest", () => {
  const sailingOf = { vessel: "MSC Anna", voyage: "445W", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC", containerCount: 2, cutoffDate: null, departureDate: null };
  const ship = (id: string, more = {}) => ({ id, jobNumber: id, houseBolNumber: `HBL-${id}`, shipper: "Shanghai Tools", consignee: "Alfa s.r.o.", typeOfPackages: "Pallets", cargoDescription: "Hand tools", hsCode: "8205", incotermOrigin: "FOB", deliveryAddress: "", ...more });
  const rows = [row({ shipmentId: "a", jobNumber: "a", colli: 2, weightKg: 300 }), row({ shipmentId: "b", jobNumber: "b", colli: 1, weightKg: 100 }), row({ shipmentId: "c", jobNumber: "c", colli: 1, weightKg: 50 })];
  const mj = { mczNumber: "MCZCONSOL00000030", masterBolNumber: "MEDU1234567", bookingNumber: "BKG-77", containers: [{ containerNumber: "MSCU6119027", sealNumber: "CZ0084412", type: "40' HC", shipmentIds: ["a"] }, { containerNumber: "TGHU1111110", sealNumber: "", type: "40' HC", shipmentIds: ["b"] }] };

  it("reads prepaid or collect from the Incoterm", () => {
    expect(freightTermsOf("FOB")).toBe("Collect (FOB)");
    expect(freightTermsOf("cif")).toBe("Prepaid (CIF)");
    expect(freightTermsOf("DAP Prague")).toBe("Prepaid (DAP)");
    expect(freightTermsOf("")).toBe("");
  });

  it("is one list per container of the master job, its number, seal, Master B/L and booking among the facts, and a last list for the rest", () => {
    const lists = manifestsOf(sailingOf, "Import from Shanghai", [ship("a"), ship("b"), ship("c")], rows, mj, "2026-11-26");
    expect(lists.map((l) => [l.title, l.rows.map((r) => r.jobNumber)])).toEqual([
      ["Manifest MSC Anna 445W — MSCU6119027", ["a"]],
      ["Manifest MSC Anna 445W — TGHU1111110", ["b"]],
      ["Manifest MSC Anna 445W — not on a container yet", ["c"]],
    ]);
    expect(lists[0]!.facts.slice(-4)).toEqual([["Container", "MSCU6119027 · 40' HC"], ["Seal", "CZ0084412"], ["Master B/L", "MEDU1234567"], ["Booking", "BKG-77"]]);
    expect(lists[0]!.rows[0]).toMatchObject({ houseBol: "HBL-a", hsCode: "8205", freight: "Collect (FOB)", missing: [] });
    expect(manifestCells(lists).filter((r) => r[0]?.startsWith("Manifest"))).toHaveLength(3);
    expect(buildLoadListPdf(lists).getNumberOfPages()).toBe(3);
  });

  it("counts a shipment on two containers with each container's part only, marked, and leaves a part nobody gave empty", () => {
    const part = { shipmentId: "a", colli: 1, weightKg: 120, volumeCbm: 0.5 };
    const both = { ...mj, containers: [{ ...mj.containers[0]!, shipmentIds: ["a"], parts: [part] }, { ...mj.containers[1]!, shipmentIds: ["a", "b"] }] };
    const [first, second] = manifestsOf(sailingOf, "S", [ship("a"), ship("b")], rows.slice(0, 2), both, "2026-11-26");
    expect(first!.rows[0]).toMatchObject({ colli: 1, weightKg: 120, volumeCbm: 0.5, marks: ["Part shipment"], missing: [] });
    expect(first!.totals).toEqual({ shipments: 1, colli: 1, weightKg: 120, volumeCbm: 0.5 });
    expect(second!.rows[0]).toMatchObject({ colli: 0, weightKg: 0, marks: ["Part shipment", "Weight missing", "Volume missing"], missing: ["Colli", "Weight"] });
    expect(second!.lacking).toEqual(["a (Colli, Weight)"]);
    // b is whole on the second one, and only its own figures add up there.
    expect(second!.rows[1]!.marks).toEqual([]);
    expect(second!.totals).toMatchObject({ colli: 1, weightKg: 100 });
  });

  it("marks the dangerous goods of a shipment on two containers on the one they are in, and on both while that is not known", () => {
    const marksOf = (first: object, second: object) => {
      const part = { shipmentId: "a", colli: 1, weightKg: 120, volumeCbm: 0.5 };
      const both = { ...mj, containers: [{ ...mj.containers[0]!, shipmentIds: ["a"], parts: [{ ...part, ...first }] }, { ...mj.containers[1]!, shipmentIds: ["a"], parts: [{ ...part, ...second }] }] };
      return manifestsOf(sailingOf, "S", [ship("a")], [{ ...rows[0]!, dangerous: true, adr: ["UN 1263 · class 3"] }], both, "2026-11-26").map((l) => l.rows[0]!.marks);
    };
    expect(marksOf({ adr: ["UN 1263 · class 3"] }, { adr: [] })).toEqual([["Part shipment", "DG UN 1263 · class 3"], ["Part shipment"]]);
    expect(marksOf({}, {})).toEqual([["Part shipment", "DG UN 1263 · class 3"], ["Part shipment", "DG UN 1263 · class 3"]]);
  });

  it("says a shipment on two containers is ready only when its part on each of them is", () => {
    const split = (second: { shipmentId: string; colli: number; weightKg: number; volumeCbm: number }[], more = {}) =>
      manifestMissingOf(
        manifestsOf(
          sailingOf,
          "S",
          [ship("a", more), ship("b"), ship("c")],
          rows,
          { ...mj, containers: [{ ...mj.containers[0]!, shipmentIds: ["a"], parts: [{ shipmentId: "a", colli: 1, weightKg: 120, volumeCbm: 0.5 }] }, { ...mj.containers[1]!, shipmentIds: ["a", "b"], parts: second }] },
          "2026-11-26",
        ),
      );
    // Nobody gave its part on the second container: the mark names it, as that container's manifest does.
    const lacking = split([]);
    expect(lacking.get("a")).toEqual(["Colli on TGHU1111110 · 40' HC", "Weight on TGHU1111110 · 40' HC"]);
    expect([lacking.get("b"), lacking.get("c")]).toEqual([[], []]);
    expect(split([{ shipmentId: "a", colli: 1, weightKg: 180, volumeCbm: 0.5 }]).get("a")).toEqual([]);
    // What the whole shipment lacks is said once, with no container.
    expect(split([{ shipmentId: "a", colli: 1, weightKg: 180, volumeCbm: 0.5 }], { hsCode: "" }).get("a")).toEqual(["HS code"]);
  });

  it("is one list, saying so, without a master job", () => {
    const [only] = manifestsOf(sailingOf, "Import from Shanghai", [ship("a")], rows.slice(0, 1), null, "2026-11-26");
    expect(only!.title).toBe("Manifest MSC Anna 445W");
    expect(only!.facts).toContainEqual(["Master job", "none linked"]);
  });

  it("names what a house's line still lacks", () => {
    const [list] = manifestsOf(sailingOf, "S", [ship("a", { hsCode: "", incotermOrigin: "", houseBolNumber: null })], rows.slice(0, 1), null, "2026-11-26");
    expect(list!.rows[0]!.missing).toEqual(["House B/L", "HS code", "Prepaid / collect (Incoterm)"]);
    // Under the list too, in the file for Excel as in the PDF: an empty cell alone would pass unseen (COL-2508).
    expect(list!.lacking).toEqual(["a (House B/L, HS code, Prepaid / collect (Incoterm))"]);
    expect(manifestCells([list!])).toContainEqual(["", "Still missing on this manifest: a (House B/L, HS code, Prepaid / collect (Incoterm))."]);
    // A complete manifest says nothing, and a load list is no manifest.
    expect(manifestsOf(sailingOf, "S", [ship("a")], rows.slice(0, 1), mj, "2026-11-26")[0]!.lacking).toEqual([]);
    expect(loadListOf(sailing, "S", [], rows.slice(0, 1), "2026-11-26").lacking).toEqual([]);
  });

  it("reads prepaid or collect as Customs does, by direction: an import from Incoterms Origin, an export from Incoterms Destination (Test Council S2-Q5)", () => {
    // An export sold CIF, its Origin term left as the supplier's EXW: prepaid, from Destination. It read "Collect (EXW)" from Origin.
    const exported = ship("a", { tradeDirection: "Export", incotermOrigin: "EXW", incotermDestination: "CIF" });
    expect(saleIncotermOf(exported)).toEqual({ incoterm: "CIF", field: "Incoterms Destination" });
    expect(manifestsOf(sailingOf, "S", [exported], rows.slice(0, 1), mj, "2026-11-26")[0]!.rows[0]).toMatchObject({ freight: "Prepaid (CIF)", missing: [] });
    // An export with its term typed only in Destination is complete; one with it only in Origin lacks it, named where to type it.
    const onlyOrigin = ship("a", { tradeDirection: "export", incotermOrigin: "FOB", incotermDestination: "" });
    expect(manifestsOf(sailingOf, "S", [onlyOrigin], rows.slice(0, 1), mj, "2026-11-26")[0]!.rows[0]!.missing).toEqual(["Prepaid / collect (Incoterms Destination)"]);
    // An import keeps reading Origin; a shipment with no direction, whichever is filled in.
    expect(saleIncotermOf({ tradeDirection: "Import", incotermOrigin: "FOB", incotermDestination: "DAP" })).toEqual({ incoterm: "FOB", field: "Incoterms Origin" });
    expect(saleIncotermOf({ tradeDirection: "", incotermOrigin: "", incotermDestination: "DAP" })).toEqual({ incoterm: "DAP", field: "Incoterm" });
  });

  it("names the Master Job's houses that are not linked to the sailing under their container's list, never leaves them off unsaid (Test Council S2-06)", () => {
    // CZLCL…320 is on container MSCU6119027 of the Master Job but could not be linked to the sailing; CZLCL…330 is on
    // the Master Job on no container. The linked ones a, b, c are the sailing's own.
    const houses = [
      { shipmentId: "a", jobNumber: "a" },
      { shipmentId: "b", jobNumber: "b" },
      { shipmentId: "x320", jobNumber: "CZLCL00000320" },
      { shipmentId: "x330", jobNumber: "CZLCL00000330" },
    ];
    const withUnlinked = { ...mj, containers: [{ ...mj.containers[0]!, shipmentIds: ["a", "x320"] }, mj.containers[1]!], houses };
    const lists = manifestsOf(sailingOf, "Import from Shanghai", [ship("a"), ship("b"), ship("c")], rows, withUnlinked, "2026-11-26");
    expect(lists.map((l) => [l.title, l.rows.map((r) => r.jobNumber), l.notLinked])).toEqual([
      ["Manifest MSC Anna 445W — MSCU6119027", ["a"], ["CZLCL00000320"]],
      ["Manifest MSC Anna 445W — TGHU1111110", ["b"], []],
      ["Manifest MSC Anna 445W — not on a container yet", ["c"], ["CZLCL00000330"]],
    ]);
    // Said in the file for Excel and in the PDF alike.
    expect(manifestCells(lists)).toContainEqual(["", "On the Master Job but not linked to this sailing, so not on the list: CZLCL00000320. Link it to the sailing, or take it off the Master Job."]);
    expect(buildLoadListPdf(lists).getNumberOfPages()).toBe(3);
    // Only a house on no container, and none of the sailing's own left: its own last list still names it.
    const onlyUnlinked = manifestsOf(sailingOf, "S", [ship("a")], rows.slice(0, 1), { ...mj, containers: [{ ...mj.containers[0]!, shipmentIds: ["a"] }], houses: [{ shipmentId: "a", jobNumber: "a" }, houses[3]!] }, "2026-11-26");
    expect(onlyUnlinked.map((l) => [l.rows.length, l.notLinked])).toEqual([
      [1, []],
      [0, ["CZLCL00000330"]],
    ]);
    // A Master Job with no containers yet: its one list names them all.
    expect(manifestsOf(sailingOf, "S", [ship("a")], rows.slice(0, 1), { ...mj, containers: [], houses }, "2026-11-26")[0]!.notLinked).toEqual(["b", "CZLCL00000320", "CZLCL00000330"]);
    // A cancelled shipment linked to the sailing is the sailing's own (counted as cancelled), not "not linked"; an older API sends no houses.
    expect(manifestsOf(sailingOf, "S", [ship("a")], [row({ shipmentId: "a", jobNumber: "a", counted: false })], { ...mj, containers: [], houses: houses.slice(0, 1) }, "2026-11-26")[0]!.notLinked).toEqual([]);
    expect(manifestsOf(sailingOf, "S", [ship("a")], rows.slice(0, 1), mj, "2026-11-26").every((l) => l.notLinked.length === 0)).toBe(true);
    // A load list knows no Master Job.
    expect(loadListOf(sailing, "S", [], [], "2026-11-26").notLinked).toEqual([]);
  });

  it("waits for the sailing's Master Job to be read, and says why, instead of printing 'none linked' (Test Council S2-13)", () => {
    expect(manifestNotReady({ answered: false, failed: false })).toBe("reading the sailing's Master Job…");
    expect(manifestNotReady({ answered: false, failed: true })).toBe("the sailing's Master Job could not be read");
    expect(manifestNotReady({ answered: true, failed: false })).toBeNull();
    // A Master Job read before and read again with a failure is still the one read.
    expect(manifestNotReady({ answered: true, failed: true })).toBeNull();
  });

  it("keeps only the manifest waiting for the Master Job's read; the load list is made at once (Test Council S2-13)", () => {
    const unread = { answered: false, failed: false };
    expect(listUnready("manifestPdf", unread)).toBe("reading the sailing's Master Job…");
    expect(listUnready("manifestCsv", { answered: false, failed: true })).toBe("the sailing's Master Job could not be read");
    expect(listUnready("pdf", unread)).toBeNull();
    expect(listUnready("csv", unread)).toBeNull();
    expect(listUnready("manifestPdf", { answered: true, failed: false })).toBeNull();
  });

  it("names the file the browser could not make as the one asked for", () => {
    expect(listFailedWords("pdf")).toBe("The load list's PDF could not be made. Try again.");
    expect(listFailedWords("csv")).toBe("The load list's CSV file could not be made. Try again.");
    expect(listFailedWords("manifestPdf")).toBe("The manifest's PDF could not be made. Try again.");
    expect(listFailedWords("manifestCsv")).toBe("The manifest's CSV file could not be made. Try again.");
  });
});
