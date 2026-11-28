import { jsPDF } from "jspdf";
import { fontFile } from "@/lib/pdfFonts";
import { LOAD_LIST_COLUMNS, loadListFileName, notLinkedWords, type LoadList, type LoadListRow } from "./loadList";

// A sailing's load list as a PDF (Council Outlay 14, A8): A4 landscape, the sailing's facts on top,
// one row per shipment with the headings repeated on every page, the totals, and room to sign. Made
// in the browser from the model (lib loadList). Set in a face with Czech letters when its files load;
// in the PDF's own Helvetica, the accents taken off, when they do not.

const PAGE_W = 297;
const PAGE_H = 210;
const MARGIN = 10;
const WIDTH = PAGE_W - 2 * MARGIN;
const INK = "#0f172a";
const MUTED = "#64748b";
const LINE = "#cbd5e1";
const HEAD = "#eef2ff";
const UNICODE_FACE = "DejaVuSans";

/** Column widths in mm, in the order of LOAD_LIST_COLUMNS; they add up to the page's width. */
const WIDTHS = [8, 24, 22, 30, 30, 10, 16, 17, 18, 26, 16, 14, 20, 26] as const;
const RIGHT = new Set([0, 5, 7, 8]);

export interface PdfFonts {
  regular: string;
  bold: string;
}

const toHelvetica = (v: string) =>
  v
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/×/g, "x")
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .replace(/[^ -~ -ÿ]/g, "?");

/** The height of a line of a row, in mm. */
const LINE_H = 3.4;
/** The most lines a row may have and still fit on a page under the headings (the footer kept clear). */
const MAX_LINES = Math.floor((PAGE_H - 16 - MARGIN - 7 - 2.6) / LINE_H);
/** What stands at the end of a cell cut short: the reader sees that more was there. */
export const CUT_MARK = "… (cut)";

/**
 * A cell's lines as its row prints them: all of them - the row grows to the longest cell, so a long
 * delivery address keeps its end on the list handed over. Only a cell longer than a whole page is
 * cut, and its last line says so.
 */
export function cellLines(lines: readonly string[], max = MAX_LINES): string[] {
  return lines.length <= max ? [...lines] : [...lines.slice(0, max - 1), CUT_MARK];
}

const cellsOf = (r: LoadListRow): string[] => [
  String(r.no),
  r.jobNumber,
  r.houseBol,
  r.shipper,
  r.consignee,
  r.colli > 0 ? r.colli.toLocaleString("en-US") : "",
  r.packages,
  r.weightKg > 0 ? r.weightKg.toLocaleString("en-US", { maximumFractionDigits: 1 }) : "",
  r.volumeCbm > 0 ? r.volumeCbm.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "",
  r.cargo,
  r.hsCode,
  r.freight,
  r.marks.join(", "),
  r.delivery,
];

/** The load list as a PDF document - or several (a manifest per container), each starting on a page of its own. */
export function buildLoadListPdf(lists: LoadList | readonly LoadList[], fonts?: PdfFonts): jsPDF {
  const all = Array.isArray(lists) ? (lists as readonly LoadList[]) : [lists as LoadList];
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape", compress: true });
  let face = "helvetica";
  if (fonts) {
    doc.addFileToVFS("DejaVuSans.ttf", fonts.regular);
    doc.addFont("DejaVuSans.ttf", UNICODE_FACE, "normal");
    doc.addFileToVFS("DejaVuSans-Bold.ttf", fonts.bold);
    doc.addFont("DejaVuSans-Bold.ttf", UNICODE_FACE, "bold");
    face = UNICODE_FACE;
  }
  const clean = (v: string) => (face === UNICODE_FACE ? v.replace(/\s/g, " ") : toHelvetica(v.replace(/\s/g, " ")));
  const font = (style: "normal" | "bold", size: number, colour = INK) => {
    doc.setFont(face, style);
    doc.setFontSize(size);
    doc.setTextColor(colour);
  };
  doc.setProperties({ title: toHelvetica(all[0]?.title ?? "Load list") });
  all.forEach((list, n) => {
  if (n > 0) doc.addPage();

  // ── Title and the sailing's facts, four to a line ──
  font("bold", 16);
  doc.text(clean(list.title), MARGIN, MARGIN + 6);
  font("normal", 8, MUTED);
  doc.text(clean(`Made on ${list.madeOn}`), MARGIN + WIDTH, MARGIN + 6, { align: "right" });
  let y = MARGIN + 14;
  const factW = WIDTH / 4;
  list.facts.forEach(([label, value], i) => {
    const x = MARGIN + (i % 4) * factW;
    if (i > 0 && i % 4 === 0) y += 10;
    font("bold", 6.5, MUTED);
    doc.text(clean(label.toUpperCase()), x, y);
    font("bold", 9.5);
    doc.text(doc.splitTextToSize(clean(value || "—"), factW - 4)[0] ?? "", x, y + 4.5);
  });
  y += 11;

  // ── The table: headings on every page, a row as high as its longest cell ──
  const xs = WIDTHS.reduce<number[]>((acc, w, i) => [...acc, (acc[i - 1] ?? MARGIN) + (i > 0 ? WIDTHS[i - 1]! : 0)], []);
  const head = () => {
    doc.setFillColor(HEAD);
    doc.rect(MARGIN, y, WIDTH, 7, "F");
    font("bold", 6.5, MUTED);
    LOAD_LIST_COLUMNS.forEach((title, i) => doc.text(clean(title.toUpperCase()), RIGHT.has(i) ? xs[i]! + WIDTHS[i]! - 1.5 : xs[i]! + 1.5, y + 4.6, { align: RIGHT.has(i) ? "right" : "left" }));
    y += 7;
  };
  const drawRow = (cells: string[], bold = false) => {
    font(bold ? "bold" : "normal", 7.5);
    const wrapped = cells.map((cell, i) => (cell ? cellLines(doc.splitTextToSize(clean(cell), WIDTHS[i]! - 3) as string[]) : []));
    const height = Math.max(1, ...wrapped.map((w) => w.length)) * LINE_H + 2.6;
    if (y + height > PAGE_H - 16) {
      doc.addPage();
      y = MARGIN;
      head();
      font(bold ? "bold" : "normal", 7.5);
    }
    wrapped.forEach((lines, i) => lines.forEach((line, n) => doc.text(line, RIGHT.has(i) ? xs[i]! + WIDTHS[i]! - 1.5 : xs[i]! + 1.5, y + 4 + n * LINE_H, { align: RIGHT.has(i) ? "right" : "left" })));
    y += height;
    doc.setDrawColor(LINE);
    doc.setLineWidth(0.15);
    doc.line(MARGIN, y, MARGIN + WIDTH, y);
  };
  head();
  if (list.rows.length === 0) drawRow(["", "No shipments in the box yet.", "", "", "", "", "", "", "", "", "", "", "", ""]);
  list.rows.forEach((r) => drawRow(cellsOf(r)));
  const t = list.totals;
  drawRow(
    ["", `Total: ${t.shipments} ${t.shipments === 1 ? "shipment" : "shipments"}`, "", "", "", t.colli.toLocaleString("en-US"), "", t.weightKg.toLocaleString("en-US", { maximumFractionDigits: 1 }), t.volumeCbm.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), "", "", "", "", ""],
    true,
  );
  if (list.cancelled > 0) {
    font("normal", 7.5, MUTED);
    doc.text(clean(`${list.cancelled} cancelled ${list.cancelled === 1 ? "shipment is" : "shipments are"} linked to the sailing and left off this list.`), MARGIN, y + 5);
    y += 6;
  }
  // Left behind: named, so nobody looks for them in the box.
  if (list.shortShipped.length > 0) {
    font("normal", 7.5, MUTED);
    const lines = doc.splitTextToSize(clean(`Short-shipped, not on this list: ${list.shortShipped.join(", ")}.`), PAGE_W - 2 * MARGIN) as string[];
    doc.text(lines, MARGIN, y + 5);
    y += 2 + 4 * lines.length;
  }
  // On the Master Job but not linked to the sailing: named, never left off unsaid (Test Council S2-06).
  if (list.notLinked.length > 0) {
    font("normal", 7.5, MUTED);
    const lines = doc.splitTextToSize(clean(notLinkedWords(list.notLinked)), PAGE_W - 2 * MARGIN) as string[];
    doc.text(lines, MARGIN, y + 5);
    y += 2 + 4 * lines.length;
  }

  // ── Room to sign, kept together ──
  if (y + 22 > PAGE_H - 12) {
    doc.addPage();
    y = MARGIN;
  }
  y += 16;
  font("normal", 7.5, MUTED);
  ["Loaded by", "Checked by", "Date"].forEach((label, i) => {
    const x = MARGIN + i * (WIDTH / 3);
    doc.setDrawColor(MUTED);
    doc.setLineWidth(0.2);
    doc.line(x, y, x + WIDTH / 3 - 12, y);
    doc.text(label, x, y + 4);
  });
  });

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    font("normal", 7.5, MUTED);
    doc.text(clean("Weights and volumes are the shipments' declared figures, as Box utilization counts them."), MARGIN, PAGE_H - 7);
    doc.text(`Page ${page} of ${pages}`, MARGIN + WIDTH, PAGE_H - 7, { align: "right" });
  }
  return doc;
}

/** Makes the load list's PDF in the browser and hands it to the user as a download. Without the font files it is still made, in Helvetica. */
export async function downloadLoadListPdf(list: LoadList | readonly LoadList[], fileName?: string): Promise<void> {
  const fonts = await Promise.all([fontFile("/fonts/DejaVuSans.ttf"), fontFile("/fonts/DejaVuSans-Bold.ttf")]).then(
    ([regular, bold]) => ({ regular, bold }),
    () => undefined,
  );
  const first = Array.isArray(list) ? (list as readonly LoadList[])[0] : (list as LoadList);
  buildLoadListPdf(list, fonts).save(fileName ?? `${loadListFileName(first?.title ?? "Load list")}.pdf`);
}
