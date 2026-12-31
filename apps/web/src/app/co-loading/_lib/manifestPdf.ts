import { jsPDF } from "jspdf";
import { cellLines, pdfFonts, pdfPen, twoLines, type PdfFonts } from "@/lib/loadListPdf";
import type { Manifest } from "./manifest";

// The manifest as a PDF: A4 on its side, the container and its dates on top, one row per shipment, the total below. The
// headings stand on every page. Made in the browser.

const PAGE_W = 297;
const PAGE_H = 210;
const MARGIN = 12;
const WIDTH = PAGE_W - 2 * MARGIN;
const MUTED = "#64748b";
const LINE = "#cbd5e1";
const HEAD = "#eef2ff";
const COLUMNS = ["No.", "HBL", "Shipper", "Consignee", "Colli", "Weight (kg)", "Volume (cbm)", "Dangerous goods"] as const;
const WIDTHS = [10, 38, 62, 62, 16, 25, 27, 33] as const;
const RIGHT = new Set([4, 5, 6]);
const LINE_H = 3.8;
const HEAD_H = 8;
/** Where the table must end: the footer stands below. */
const BOTTOM = PAGE_H - MARGIN - 8;
const FACTS_IN_ROW = 3;

const plain = (n: number, places: number) => (n > 0 ? n.toLocaleString("en-US", { maximumFractionDigits: places, useGrouping: false }) : "-");

export function buildManifestPdf(m: Manifest, fonts?: PdfFonts): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape", compress: true });
  const { clean, font } = pdfPen(doc, fonts);
  const split = (v: string, width: number) => doc.splitTextToSize(clean(v), width) as string[];
  const xs = WIDTHS.map((_, i) => MARGIN + WIDTHS.slice(0, i).reduce((a, b) => a + b, 0));
  const put = (lines: readonly string[], i: number, y: number) => lines.forEach((t, n) => (RIGHT.has(i) ? doc.text(t, xs[i]! + WIDTHS[i]! - 2, y + n * LINE_H, { align: "right" }) : doc.text(t, xs[i]! + 2, y + n * LINE_H)));
  doc.setProperties({ title: `Manifest ${m.title}` });

  font("bold", 15);
  const title = twoLines(split(`Manifest ${m.title}`, WIDTH));
  title.forEach((t, n) => doc.text(t, MARGIN, MARGIN + 5 + n * 6.5));
  let y = MARGIN + 11 + (title.length - 1) * 6.5;
  font("normal", 8, MUTED);
  doc.text(clean(`As of ${m.madeOn}`), MARGIN, y);
  y += 7;

  const factW = WIDTH / FACTS_IN_ROW;
  for (let i = 0; i < m.facts.length; i += FACTS_IN_ROW) {
    font("normal", 9.5);
    const row = m.facts.slice(i, i + FACTS_IN_ROW).map(([label, value]) => ({ label, lines: split(value || "-", factW - 4) }));
    row.forEach(({ label, lines }, n) => {
      font("normal", 7, MUTED);
      doc.text(clean(label.toUpperCase()), MARGIN + n * factW, y);
      font("normal", 9.5);
      lines.forEach((t, k) => doc.text(t, MARGIN + n * factW, y + 4.4 + k * 4.2));
    });
    y += 9 + (Math.max(...row.map((r) => r.lines.length)) - 1) * 4.2 + 1.5;
  }

  const head = () => {
    doc.setFillColor(HEAD);
    doc.rect(MARGIN, y, WIDTH, HEAD_H, "F");
    font("bold", 7, MUTED);
    COLUMNS.forEach((c, i) => put([clean(c.toUpperCase())], i, y + 5.2));
    y += HEAD_H;
  };
  const row = (cells: readonly string[], style: "normal" | "bold") => {
    font(style, 8.5);
    const lines = cells.map((v, i) => cellLines(split(v, WIDTHS[i]! - 4), Math.floor((BOTTOM - MARGIN - HEAD_H - 4) / LINE_H)));
    const height = Math.max(...lines.map((l) => l.length)) * LINE_H + 3;
    if (y + height > BOTTOM) {
      doc.addPage();
      y = MARGIN;
      head();
      font(style, 8.5);
    }
    lines.forEach((l, i) => put(l, i, y + 4.4));
    y += height;
    doc.setDrawColor(LINE);
    doc.setLineWidth(0.15);
    doc.line(MARGIN, y, MARGIN + WIDTH, y);
  };
  y += 1;
  head();
  m.lines.forEach((l, i) => row([String(i + 1), l.houseBolNumber || "-", l.shipper || "-", l.consignee || "-", plain(l.colli, 0), plain(l.weightKg, 1), plain(l.volumeCbm, 3), l.dangerous], "normal"));
  row(["", `Total ${m.lines.length}`, "", "", plain(m.totals.colli, 0), plain(m.totals.weightKg, 1), plain(m.totals.volumeCbm, 3), ""], "bold");

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    font("normal", 7.5, MUTED);
    doc.text(clean(`Page ${p} of ${pages}`), PAGE_W - MARGIN, PAGE_H - MARGIN + 2, { align: "right" });
  }
  return doc;
}

/** Hands the manifest over as a download; false when it was made without the font files, for the message to say so (NO_FONT_WORDS). */
export async function downloadManifestPdf(m: Manifest, fileName: string): Promise<boolean> {
  const fonts = await pdfFonts();
  buildManifestPdf(m, fonts).save(fileName);
  return !!fonts;
}
