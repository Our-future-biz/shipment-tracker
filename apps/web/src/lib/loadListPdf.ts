import { jsPDF } from "jspdf";
import { fontFile } from "@/lib/pdfFonts";
import { lackingWords, LOAD_LIST_COLUMNS, loadListFileName, notLinkedWords, PART_SHIPMENT, type LoadList, type LoadListRow } from "./loadList";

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

/** Column widths in mm, in the order of LOAD_LIST_COLUMNS; they add up to the page's width. The shipment's holds the longest job number on one line, the marks' the longest word ("Temperature"), the volume's a total of over a thousand cbm. */
export const WIDTHS = [8, 32, 21, 25, 26, 10, 16, 17, 18, 22, 20, 14, 25, 23] as const;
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
/** The headings' row: two lines of small bold capitals, so a narrow column's heading wraps instead of printing over the next (COL-1824). */
const HEAD_LINE_H = 2.7;
const HEAD_H = 2 * HEAD_LINE_H + 3.2;
/** The most lines a row may have and still fit on a page under the headings (the footer kept clear). */
const MAX_LINES = Math.floor((PAGE_H - 16 - MARGIN - HEAD_H - 2.6) / LINE_H);
/** What stands at the end of a cell cut short: the reader sees that more was there. */
export const CUT_MARK = "… (cut)";

/**
 * A heading's lines, or a sailing fact's: the first two as split to the column, the second ending in "..." when more
 * was there - a fact such as "not on a container of the master job" is no longer cut after "master" unsaid (COL-1873).
 */
export function twoLines(lines: readonly string[]): string[] {
  if (lines.length <= 2) return [...lines];
  // Three dots, not the one sign: the PDF's own Helvetica has no "…".
  return [lines[0]!, `${lines[1]!.replace(/[\s.,;:]+$/, "")}...`];
}

/**
 * A text on one line no wider than `width` (mm, as `measure` gives it): as it is when it fits, else cut at a word
 * where it can and ending in "..." - a long vessel name, service name or route never runs off the page or over the
 * text beside it, cut unsaid (COL-2777, COL-2779).
 */
export function oneLine(text: string, width: number, measure: (text: string) => number): string {
  if (measure(text) <= width) return text;
  let cut = text;
  while (cut.length > 0 && measure(`${cut}...`) > width) cut = cut.slice(0, -1);
  const atWord = cut.replace(/\s+\S*$/, "");
  const kept = (atWord.length >= cut.length * 0.6 ? atWord : cut).replace(/[\s.,;:\-–>]+$/, "");
  return `${kept}...`;
}

/** The headings' font size, and the smallest it may shrink to so a long word still fits its column. */
export const HEAD_SIZE = 6.5;
const HEAD_SIZE_MIN = 4.5;

/**
 * The headings of the table as the PDF prints them: each in the size at which its longest word fits its column
 * (so "COLLI" or "PACKAGES" is never broken inside the word), then split to the column's width.
 * `measure`: a text's width in mm at HEAD_SIZE; `split`: jsPDF's splitTextToSize at the given size.
 */
export const headingLines = (
  measure: (text: string) => number,
  split: (text: string, width: number, size: number) => string[],
): { lines: string[]; size: number }[] =>
  LOAD_LIST_COLUMNS.map((title, i) => {
    const text = title.toUpperCase();
    const room = WIDTHS[i]! - 3;
    const widest = Math.max(...text.split(/\s+/).map(measure));
    const size = widest > room ? Math.max(HEAD_SIZE_MIN, Math.floor(((HEAD_SIZE * room) / widest) * 10) / 10) : HEAD_SIZE;
    return { lines: twoLines(split(text, room, size)), size };
  });

/** The mm a line of a sailing fact's value takes, and the room under a line of facts for its labels and gap. */
const FACT_LINE_H = 4;
const FACT_ROW_GAP = 6;

/**
 * A cell's lines as its row prints them: all of them - the row grows to the longest cell, so a long
 * delivery address keeps its end on the list handed over. Only a cell longer than a whole page is
 * cut, and its last line says so.
 */
export function cellLines(lines: readonly string[], max = MAX_LINES): string[] {
  return lines.length <= max ? [...lines] : [...lines.slice(0, max - 1), CUT_MARK];
}

/** A volume to the third decimal the CSV file has too, so the printed rows add up to the printed total. */
const volumeText = (cbm: number) => cbm.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 3, useGrouping: false });
/** A count or a weight without a thousands comma, as the other papers have it: abroad "2,000" reads as two. */
const plainText = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1, useGrouping: false });

const cellsOf = (r: LoadListRow): string[] => [
  String(r.no),
  r.jobNumber,
  r.houseBol,
  r.shipper,
  r.consignee,
  r.colli > 0 ? plainText(r.colli) : "",
  r.packages,
  r.weightKg > 0 ? plainText(r.weightKg) : "",
  r.volumeCbm > 0 ? volumeText(r.volumeCbm) : "",
  r.cargo,
  r.hsCode,
  r.freight,
  r.marks.join(", "),
  r.delivery,
];

/** Sets a document in the face with Czech letters when its files are there, else in its own Helvetica: `clean` gives a text as that face can print it. */
export function pdfPen(doc: jsPDF, fonts?: PdfFonts) {
  const face = fonts ? UNICODE_FACE : "helvetica";
  if (fonts) {
    doc.addFileToVFS("DejaVuSans.ttf", fonts.regular);
    doc.addFont("DejaVuSans.ttf", UNICODE_FACE, "normal");
    doc.addFileToVFS("DejaVuSans-Bold.ttf", fonts.bold);
    doc.addFont("DejaVuSans-Bold.ttf", UNICODE_FACE, "bold");
  }
  return {
    clean: (v: string) => (fonts ? v.replace(/\s/g, " ") : toHelvetica(v.replace(/\s/g, " "))),
    font: (style: "normal" | "bold", size: number, colour = INK) => {
      doc.setFont(face, style);
      doc.setFontSize(size);
      doc.setTextColor(colour);
    },
  };
}

/** The face's files; undefined when they could not be loaded. */
export const pdfFonts = (): Promise<PdfFonts | undefined> =>
  Promise.all([fontFile("/fonts/DejaVuSans.ttf"), fontFile("/fonts/DejaVuSans-Bold.ttf")]).then(
    ([regular, bold]) => ({ regular, bold }),
    () => undefined,
  );

/** The load list as a PDF document - or several (a manifest per container), each starting on a page of its own. */
export function buildLoadListPdf(lists: LoadList | readonly LoadList[], fonts?: PdfFonts): jsPDF {
  const all = Array.isArray(lists) ? (lists as readonly LoadList[]) : [lists as LoadList];
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape", compress: true });
  const { clean, font } = pdfPen(doc, fonts);
  doc.setProperties({ title: toHelvetica(all[0]?.title ?? "Load list") });
  all.forEach((list, n) => {
  if (n > 0) doc.addPage();

  // ── Title and the sailing's facts, four to a line ──
  font("normal", 8, MUTED);
  const madeOn = clean(`Made on ${list.madeOn}`);
  const madeOnW = doc.getTextWidth(madeOn);
  doc.text(madeOn, MARGIN + WIDTH, MARGIN + 6, { align: "right" });
  font("bold", 16);
  doc.text(oneLine(clean(list.title), WIDTH - madeOnW - 4, (t) => doc.getTextWidth(t)), MARGIN, MARGIN + 6);
  let y = MARGIN + 14;
  const factW = WIDTH / 4;
  // Up to two lines of each fact's value; a line of facts is as high as its longest, and the table moves down with it.
  font("bold", 9.5);
  const factValues = list.facts.map(([, value]) => twoLines(doc.splitTextToSize(clean(value || "—"), factW - 4) as string[]));
  for (let start = 0; start < list.facts.length; start += 4) {
    const lineCount = Math.max(1, ...factValues.slice(start, start + 4).map((v) => v.length));
    list.facts.slice(start, start + 4).forEach(([label], k) => {
      const x = MARGIN + k * factW;
      font("bold", 6.5, MUTED);
      doc.text(clean(label.toUpperCase()), x, y);
      font("bold", 9.5);
      factValues[start + k]!.forEach((line, n) => doc.text(line, x, y + 4.5 + n * FACT_LINE_H));
    });
    y += lineCount * FACT_LINE_H + FACT_ROW_GAP;
  }
  y += 1;

  // ── The table: headings on every page, a row as high as its longest cell ──
  const xs = WIDTHS.reduce<number[]>((acc, w, i) => [...acc, (acc[i - 1] ?? MARGIN) + (i > 0 ? WIDTHS[i - 1]! : 0)], []);
  const head = () => {
    doc.setFillColor(HEAD);
    doc.rect(MARGIN, y, WIDTH, HEAD_H, "F");
    font("bold", HEAD_SIZE, MUTED);
    const headings = headingLines(
      (text) => doc.getTextWidth(clean(text)),
      (text, width, size) => {
        doc.setFontSize(size);
        const lines = doc.splitTextToSize(clean(text), width) as string[];
        doc.setFontSize(HEAD_SIZE);
        return lines;
      },
    );
    headings.forEach(({ lines, size }, i) => {
      doc.setFontSize(size);
      lines.forEach((line, n) => doc.text(line, RIGHT.has(i) ? xs[i]! + WIDTHS[i]! - 1.5 : xs[i]! + 1.5, y + 3.6 + n * HEAD_LINE_H, { align: RIGHT.has(i) ? "right" : "left" }));
    });
    doc.setFontSize(HEAD_SIZE);
    y += HEAD_H;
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
    ["", `Total: ${t.shipments} ${t.shipments === 1 ? "shipment" : "shipments"}`, "", "", "", plainText(t.colli), "", plainText(t.weightKg), volumeText(t.volumeCbm), "", "", "", "", ""],
    true,
  );
  // A note under the table, in the font set for it.
  const note = (words: string) => {
    const lines = doc.splitTextToSize(clean(words), PAGE_W - 2 * MARGIN) as string[];
    // One with no room left starts a new page, never runs over the foot of this one.
    if (y + 5 + 4 * lines.length > PAGE_H - 12) {
      doc.addPage();
      y = MARGIN;
    }
    doc.text(lines, MARGIN, y + 5);
    y += 2 + 4 * lines.length;
  };
  font("normal", 7.5, MUTED);
  if (list.cancelled > 0) note(`${list.cancelled} cancelled ${list.cancelled === 1 ? "shipment is" : "shipments are"} left off this list.`);
  // Left behind: named, so nobody looks for them in the box.
  if (list.shortShipped.length > 0) note(`Short-shipped, not on this list: ${list.shortShipped.join(", ")}.`);
  // On the Master Job but not linked to the sailing: named, never left off unsaid (Test Council S2-06).
  if (list.notLinked.length > 0) note(notLinkedWords(list.notLinked));
  // What its shipments still lack, named: an empty cell alone would pass unseen (COL-2508).
  font("bold", 7.5);
  if (list.lacking.length > 0) note(lackingWords(list.lacking));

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

  const partNote = all.some((l) => l.rows.some((r) => r.marks.includes(PART_SHIPMENT))) ? " A part shipment counts with this container's part only." : "";
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    font("normal", 7.5, MUTED);
    doc.text(clean("Weights and volumes are the shipments' declared figures, as Box utilization counts them." + partNote), MARGIN, PAGE_H - 7);
    doc.text(`Page ${page} of ${pages}`, MARGIN + WIDTH, PAGE_H - 7, { align: "right" });
  }
  return doc;
}

/** What a download's message adds when the PDF was made without the font files. */
export const NO_FONT_WORDS = "The font could not be loaded, so accents are missing in the PDF. Download it again for the accents.";

/** Makes the load list's PDF in the browser and hands it to the user as a download. Without the font files it is still made, in Helvetica; false then, for the message to say so (NO_FONT_WORDS). */
export async function downloadLoadListPdf(list: LoadList | readonly LoadList[], fileName?: string): Promise<boolean> {
  const fonts = await pdfFonts();
  const first = Array.isArray(list) ? (list as readonly LoadList[])[0] : (list as LoadList);
  buildLoadListPdf(list, fonts).save(fileName ?? `${loadListFileName(first?.title ?? "Load list")}.pdf`);
  return !!fonts;
}
