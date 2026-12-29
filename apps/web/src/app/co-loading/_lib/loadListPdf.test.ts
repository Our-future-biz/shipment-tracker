import { readFileSync } from "node:fs";
import { jsPDF } from "jspdf";
import { describe, expect, it } from "vitest";
import { LOAD_LIST_COLUMNS, loadListOf, manifestsOf } from "./loadList";
import { buildLoadListPdf, cellLines, CUT_MARK, headingLines, oneLine, twoLines, WIDTHS } from "./loadListPdf";

// What the PDF draws, as its page content holds it before it is compressed: Helvetica text stands there as written.
const drawn = (doc: ReturnType<typeof buildLoadListPdf>) => (doc.internal as unknown as { pages: (string[] | undefined)[] }).pages.flatMap((p) => p ?? []).join("\n");

const sailing = { vessel: "WEEK 51", voyage: "", pol: "Shanghai", pod: "Hamburg", hub: "Praha", containerType: "40' HC", containerCount: 1, cutoffDate: null, departureDate: null };
const row = {
  shipmentId: "s1",
  jobNumber: "CZLCL00000001",
  customer: "",
  status: "",
  counted: true,
  colli: 3,
  weightKg: 500,
  volumeCbm: 2,
  freightTons: 2,
  weightMissing: false,
  volumeMissing: false,
  dangerous: false,
  adr: [],
  notStackable: false,
  outOfGauge: false,
  temperatureControlled: false,
} as never;

describe("the load list PDF (Council Outlay 14, A8)", () => {
  it("prints the whole of a long delivery address: the row grows, nothing is cut at six lines", () => {
    const address = "Logisticke centrum Praha-Jih, hala C, rampa 12, Prumyslova 1472/11, 102 00 Praha 10 - Hostivar, Ceska republika, kontakt p. Novak +420 777 123 456, prijem 7:00-14:00";
    const list = loadListOf(sailing, "Import", [{ id: "s1", jobNumber: "CZLCL00000001", deliveryAddress: address }], [row], "2026-11-25");
    const doc = buildLoadListPdf(list);
    // The address takes more than six lines of its column.
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    expect((doc.splitTextToSize(address, 24 - 3) as string[]).length).toBeGreaterThan(6);
    expect(drawn(doc)).toContain("14:00");
    expect(drawn(doc)).not.toContain(CUT_MARK);
  });

  it("names under a manifest what its shipments still lack; a load list does not (COL-2508)", () => {
    expect(drawn(buildLoadListPdf(manifestsOf(sailing, "Import", [], [row], null, "2026-11-25")))).toContain("Still missing on this manifest: CZLCL00000001");
    expect(drawn(buildLoadListPdf(loadListOf(sailing, "Import", [], [row], "2026-11-25")))).not.toContain("Still missing");
    // Many of them: the note is printed whole, on a new page where this one has no room left.
    const many = Array.from({ length: 60 }, (_, i) => ({ ...(row as object), shipmentId: `s${i}`, jobNumber: `CZLCL${String(i).padStart(8, "0")}` }) as never);
    const one = buildLoadListPdf(manifestsOf(sailing, "Import", [], many, null, "2026-11-25"));
    expect(drawn(one).split("Still missing on this manifest")[1]).toContain("CZLCL00000059");
    expect(one.getNumberOfPages()).toBeGreaterThan(buildLoadListPdf(loadListOf(sailing, "Import", [], many, "2026-11-25")).getNumberOfPages());
  });

  it("prints volumes to the third decimal, as the CSV file does: the rows add up to the total", () => {
    const two = [row, { ...(row as object), shipmentId: "s2", jobNumber: "CZLCL00000002" } as never].map((r, i) => ({ ...(r as object), volumeCbm: [0.123, 0.334][i] }) as never);
    const text = drawn(buildLoadListPdf(loadListOf(sailing, "Import", [], two, "2026-11-25")));
    for (const volume of ["0.123", "0.334", "0.457"]) expect(text).toContain(`(${volume}) Tj`);
  });

  it("prints a total of over a thousand cbm on one line of its column", () => {
    const doc = new jsPDF({ unit: "mm" });
    doc.addFileToVFS("DejaVuSans-Bold.ttf", readFileSync(new URL("../../../../public/fonts/DejaVuSans-Bold.ttf", import.meta.url)).toString("base64"));
    doc.addFont("DejaVuSans-Bold.ttf", "DejaVuSans", "bold");
    doc.setFont("DejaVuSans", "bold");
    doc.setFontSize(7.5);
    expect(doc.splitTextToSize("1,234.567", WIDTHS[LOAD_LIST_COLUMNS.indexOf("Volume (cbm)")]! - 3)).toEqual(["1,234.567"]);
  });

  it("prints no note under the table over the page's foot, however many rows stand above it", () => {
    // The baseline of a page's foot, and of every note, in points from the page's bottom.
    const baseline = (page: string[], words: string) => page.flatMap((op) => (op.includes(words) ? [Number(/([\d.]+) Td/.exec(op)![1])] : []));
    for (let count = 1; count <= 40; count++) {
      const rows = Array.from({ length: count }, (_, i) => ({ ...(row as object), shipmentId: `s${i}`, jobNumber: `CZLCL${String(i).padStart(8, "0")}` }) as never);
      const list = { ...loadListOf(sailing, "Import", [], rows, "2026-11-25"), cancelled: 1, shortShipped: ["CZLCL00000900"], notLinked: ["CZLCL00000901"] };
      const pages = (buildLoadListPdf(list).internal as unknown as { pages: (string[] | undefined)[] }).pages.filter((p) => p !== undefined);
      const notes = pages.flatMap((page) => ["left off this list", "Short-shipped, not on this list", "On the Master Job but not linked"].flatMap((words) => baseline(page, words)));
      expect(notes, `${count} rows`).toHaveLength(3);
      // The foot stands 7 mm above the bottom: every note clears it by a line.
      expect(Math.min(...notes), `${count} rows`).toBeGreaterThan(((7 + 3) * 72) / 25.4);
    }
  });

  it("cuts only a cell longer than a page, and marks it", () => {
    const lines = Array.from({ length: 80 }, (_, i) => `line ${i + 1}`);
    const cut = cellLines(lines);
    expect(cut.length).toBeLessThan(80);
    expect(cut.at(-1)).toBe(CUT_MARK);
    expect(cut.at(-2)).toBe(`line ${cut.length - 1}`);
    expect(cellLines(lines.slice(0, 12))).toEqual(lines.slice(0, 12));
    expect(cellLines(lines.slice(0, 5), 4)).toEqual(["line 1", "line 2", "line 3", CUT_MARK]);
  });
});

describe("the load list PDF's headings and facts (COL-1824, COL-1873)", () => {
  it("keeps up to two lines, and marks a third as cut", () => {
    expect(twoLines(["one"])).toEqual(["one"]);
    expect(twoLines(["not on a container of the", "master job"])).toEqual(["not on a container of the", "master job"]);
    expect(twoLines(["a", "b,", "c"])).toEqual(["a", "b..."]);
  });

  it("prints a whole job number on one line, in the face it is printed in too, and fills the page's width", () => {
    const doc = new jsPDF({ unit: "mm" });
    doc.addFileToVFS("DejaVuSans.ttf", readFileSync(new URL("../../../../public/fonts/DejaVuSans.ttf", import.meta.url)).toString("base64"));
    doc.addFont("DejaVuSans.ttf", "DejaVuSans", "normal");
    doc.setFont("DejaVuSans", "normal");
    doc.setFontSize(7.5);
    const column = LOAD_LIST_COLUMNS.indexOf("Shipment");
    for (const jobNumber of ["CZLCL00000103", "CZROAD00000103", "CZPROJECT00000103"]) expect(doc.splitTextToSize(jobNumber, WIDTHS[column]! - 3)).toEqual([jobNumber]);
    expect(WIDTHS.reduce<number>((sum, w) => sum + w, 0)).toBe(277);
  });

  it("breaks no mark inside a word (the co-loading run saw \"Temperatur/e\")", () => {
    const doc = new jsPDF({ unit: "mm" });
    doc.addFileToVFS("DejaVuSans.ttf", readFileSync(new URL("../../../../public/fonts/DejaVuSans.ttf", import.meta.url)).toString("base64"));
    doc.addFont("DejaVuSans.ttf", "DejaVuSans", "normal");
    doc.setFont("DejaVuSans", "normal");
    doc.setFontSize(7.5);
    const room = WIDTHS[LOAD_LIST_COLUMNS.indexOf("Marks")]! - 3;
    for (const word of "DG Part shipment, Not stackable, Out of gauge, Temperature controlled, Weight missing, Volume missing,".split(" ")) expect(doc.getTextWidth(word)).toBeLessThanOrEqual(room);
  });

  it("prints a whole HS code of ten digits on one line", () => {
    const list = loadListOf(sailing, "Import", [{ id: "s1", jobNumber: "CZLCL00000001", hsCode: "8471300000" }], [row], "2026-11-25");
    expect(drawn(buildLoadListPdf(list))).toContain("(8471300000) Tj");
  });

  it("wraps every heading into its column, in two lines at most", () => {
    const doc = buildLoadListPdf(loadListOf(sailing, "Import", [], [row], "2026-11-25"));
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    const measure = (text: string) => doc.getTextWidth(text);
    const split = (text: string, width: number, size: number) => {
      doc.setFontSize(size);
      const lines = doc.splitTextToSize(text, width) as string[];
      doc.setFontSize(6.5);
      return lines;
    };
    const headings = headingLines(measure, split);
    // "WEIGHT (KG)" and "VOLUME (CBM)" no longer fit one line of their column: they wrap instead of printing over the next.
    expect(headings[7]!.lines).toEqual(["WEIGHT", "(KG)"]);
    expect(headings[8]!.lines).toEqual(["VOLUME", "(CBM)"]);
    headings.forEach(({ lines, size }, i) => {
      expect(lines.length).toBeLessThanOrEqual(2);
      // No word is broken inside: every line is made of whole words of the heading (the fix test-run saw "COLL/I", "PACKAGE/S").
      const words = LOAD_LIST_COLUMNS[i]!.toUpperCase().split(/\s+/);
      lines.forEach((line) => line.split(/\s+/).forEach((w) => expect(words).toContain(w.replace(/\.\.\.$/, ""))));
      expect(size).toBeLessThanOrEqual(6.5);
    });
    // Each line drawn by itself (a PDF writes its brackets escaped).
    expect(drawn(doc)).toContain("(\\(CBM\\)) Tj");
  });

  it("prints the second line of a long fact instead of cutting it unsaid", () => {
    const list = loadListOf(sailing, "Import", [], [row], "2026-11-25");
    const fact = "not on a container of the master job, linked to the sailing by hand";
    const doc = buildLoadListPdf({ ...list, facts: [...list.facts, ["Container", fact]] });
    // The value takes two lines of a fact's quarter of the page; the second is printed too.
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    const lines = doc.splitTextToSize(fact, 277 / 4 - 4) as string[];
    expect(lines.length).toBe(2);
    expect(drawn(doc)).toContain(`(${lines[1]}) Tj`);
  });
});

describe("one line of a PDF that would not fit (COL-2777, COL-2779)", () => {
  const measure = (t: string) => t.length; // one mm a letter

  it("stays as it is when it fits", () => {
    expect(oneLine("WEEK 51 / 12E", 20, measure)).toBe("WEEK 51 / 12E");
  });

  it("is cut at a word and ends in three dots, never wider than its room", () => {
    const cut = oneLine("MSC ALEXANDRA VERY LONG VESSEL NAME / 123E", 25, measure);
    expect(cut).toBe("MSC ALEXANDRA VERY...");
    expect(cut.length).toBeLessThanOrEqual(25);
    expect(oneLine("Prague -> Hamburg -> Shanghai -> HUB", 22, measure)).toBe("Prague -> Hamburg...");
  });

  it("cuts inside one long word when there is no word to cut at", () => {
    expect(oneLine("ABCDEFGHIJKLMNOPQRSTUVWXYZ", 10, measure)).toBe("ABCDEFG...");
  });
});
