import { jsPDF } from "jspdf";
import { cellLines, pdfFonts, pdfPen, type PdfFonts } from "@/lib/loadListPdf";
import { paperCell, type CarrierPaper } from "./carrierPapers";

// A paper for the carrier (the shipping instruction, the VGM list) as a PDF: A4 landscape, its facts on top and its
// table under them, the headings repeated on every page. Made in the browser, as the load list is.

const [PAGE_W, PAGE_H, MARGIN] = [297, 210, 10];
const WIDTH = PAGE_W - 2 * MARGIN;
const BOTTOM = PAGE_H - 14;
const LINE_H = 3.8;
const [MUTED, LINE, HEAD] = ["#64748b", "#cbd5e1", "#eef2ff"];

export function buildCarrierPaperPdf(paper: CarrierPaper, fonts?: PdfFonts): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape", compress: true });
  const { clean, font } = pdfPen(doc, fonts);
  // A party keeps its lines.
  const wrap = (text: string, width: number) => text.split("\n").flatMap((l) => doc.splitTextToSize(clean(l), width) as string[]);
  doc.setProperties({ title: clean(paper.title) });
  font("bold", 16);
  doc.text(clean(paper.title), MARGIN, MARGIN + 6);
  let y = MARGIN + 14;

  // Three facts to a line, a line as high as its longest.
  const factW = WIDTH / 3;
  for (let start = 0; start < paper.facts.length; start += 3) {
    font("bold", 9);
    const values = paper.facts.slice(start, start + 3).map(([label, value]) => ({ label, lines: cellLines(wrap(value || "-", factW - 5), 12) }));
    values.forEach(({ label, lines }, k) => {
      const x = MARGIN + k * factW;
      font("bold", 6.5, MUTED);
      doc.text(clean(label.toUpperCase()), x, y);
      font("bold", 9);
      lines.forEach((l, n) => doc.text(l, x, y + 4.2 + n * LINE_H));
    });
    y += Math.max(...values.map((v) => v.lines.length)) * LINE_H + 5.5;
  }

  const all = paper.columns.reduce((t, c) => t + c.width, 0);
  const widths = paper.columns.map((c) => (c.width / all) * WIDTH);
  const xs = widths.map((_, i) => MARGIN + widths.slice(0, i).reduce((t, w) => t + w, 0));
  const isFigure = paper.columns.map((_, i) => paper.rows.some((r) => typeof r[i] === "number"));
  const draw = (cells: string[][], top: number, lineH: number) =>
    cells.forEach((lines, i) => lines.forEach((l, n) => doc.text(l, isFigure[i] ? xs[i]! + widths[i]! - 1.5 : xs[i]! + 1.5, top + n * lineH, { align: isFigure[i] ? "right" : "left" })));
  const head = () => {
    font("bold", 6.5, MUTED);
    const titles = paper.columns.map((c, i) => wrap(c.label.toUpperCase(), widths[i]! - 3));
    const height = Math.max(...titles.map((t) => t.length)) * 2.8 + 3.4;
    doc.setFillColor(HEAD);
    doc.rect(MARGIN, y, WIDTH, height, "F");
    draw(titles, y + 4, 2.8);
    y += height;
  };
  const row = (values: (string | number)[], bold = false) => {
    font(bold ? "bold" : "normal", 8);
    // Never higher than a page of its own.
    const cells = values.map((v, i) => cellLines(wrap(paperCell(v), widths[i]! - 3), 40));
    const height = Math.max(1, ...cells.map((c) => c.length)) * LINE_H + 2.6;
    if (y + height > BOTTOM) {
      doc.addPage();
      y = MARGIN;
      head();
      font(bold ? "bold" : "normal", 8);
    }
    draw(cells, y + 4, LINE_H);
    y += height;
    doc.setDrawColor(LINE);
    doc.setLineWidth(0.15);
    doc.line(MARGIN, y, MARGIN + WIDTH, y);
  };
  if (y > BOTTOM - 25) {
    doc.addPage();
    y = MARGIN;
  }
  head();
  paper.rows.forEach((r) => row(r));
  if (paper.total) row(paper.total, true);

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    font("normal", 7.5, MUTED);
    doc.text(clean(`Made on ${paper.madeOn}`), MARGIN, PAGE_H - 7);
    doc.text(`Page ${page} of ${pages}`, MARGIN + WIDTH, PAGE_H - 7, { align: "right" });
  }
  return doc;
}

/** Makes the PDF and hands it over as a download; false when the face with Czech letters could not be loaded (NO_FONT_WORDS). */
export async function downloadCarrierPaperPdf(paper: CarrierPaper, fileName: string): Promise<boolean> {
  const fonts = await pdfFonts();
  buildCarrierPaperPdf(paper, fonts).save(fileName);
  return !!fonts;
}
