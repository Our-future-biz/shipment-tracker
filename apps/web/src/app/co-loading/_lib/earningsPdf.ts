import { jsPDF } from "jspdf";
import { fontFile } from "@/lib/pdfFonts";
import { oneLine } from "@/lib/loadListPdf";
import type { EarningsSheet } from "./earningsSheet";

// A sailing's Earnings on one page (Council Outlay 19, F5): A4 upright - the sailing and when it was
// read on top, the four figures, what to know, the box costs, and the shipments. A box of more
// shipments than a page holds goes on to the next. Made in the browser, with Czech letters when the
// font files load.

const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN = 14;
const WIDTH = PAGE_W - 2 * MARGIN;
const BOTTOM = PAGE_H - 14;
const INK = "#0f172a";
const MUTED = "#64748b";
const AMBER = "#b45309";
const LINE = "#cbd5e1";
const HEAD = "#eef2ff";
const ROW_H = 5.2;

type Row = EarningsSheet["rows"][number];
const COLUMNS: { head: string; width: number; right?: boolean; of: (r: Omit<Row, "customer" | "grey"> & { customer?: string }) => string }[] = [
  { head: "Shipment", width: 28, of: (r) => r.shipment },
  { head: "Customer", width: 31, of: (r) => r.customer ?? "" },
  { head: "W/M", width: 13, right: true, of: (r) => r.wm },
  { head: "Revenue", width: 23, right: true, of: (r) => r.revenue },
  { head: "Own costs", width: 21, right: true, of: (r) => r.own },
  { head: "Before box", width: 22, right: true, of: (r) => r.before },
  { head: "Box share", width: 22, right: true, of: (r) => r.box },
  { head: "Profit", width: 22, right: true, of: (r) => r.profit },
];

const toHelvetica = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[–—]/g, "-").replace(/→/g, "->").replace(/[^ -~ -ÿ]/g, "?");

export function buildEarningsPdf(s: EarningsSheet, fonts?: { regular: string; bold: string }): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true });
  let face = "helvetica";
  if (fonts) {
    doc.addFileToVFS("DejaVuSans.ttf", fonts.regular);
    doc.addFont("DejaVuSans.ttf", "DejaVuSans", "normal");
    doc.addFileToVFS("DejaVuSans-Bold.ttf", fonts.bold);
    doc.addFont("DejaVuSans-Bold.ttf", "DejaVuSans", "bold");
    face = "DejaVuSans";
  }
  const clean = (v: string) => (face === "DejaVuSans" ? v : toHelvetica(v));
  const fit = (v: string, width: number) => oneLine(clean(v), width, (t) => doc.getTextWidth(t));
  const font = (style: "normal" | "bold", size: number, colour = INK) => {
    doc.setFont(face, style);
    doc.setFontSize(size);
    doc.setTextColor(colour);
  };
  /** A figure never loses a digit: it takes a smaller letter where its column is too narrow for it. */
  const figure = (v: string, x: number, y: number, width: number, size: number) => {
    const text = clean(v);
    doc.setFontSize(size);
    const needs = doc.getTextWidth(text);
    if (needs > width) doc.setFontSize((size * width) / needs);
    doc.text(text, x, y, { align: "right" });
    doc.setFontSize(size);
  };
  let y = MARGIN;
  const room = (h: number) => {
    if (y + h <= BOTTOM) return false;
    doc.addPage();
    y = MARGIN;
    return true;
  };
  const sentence = (v: string, size: number, colour: string) => {
    font("normal", size, colour);
    for (const line of doc.splitTextToSize(clean(v), WIDTH) as string[]) {
      if (room(4)) font("normal", size, colour);
      doc.text(line, MARGIN, y + 3);
      y += 4;
    }
  };
  doc.setProperties({ title: toHelvetica(s.title) });

  font("bold", 15);
  doc.text(fit(s.title, WIDTH), MARGIN, y + 5);
  font("normal", 9.5);
  doc.text(fit([s.service, s.facts].filter(Boolean).join(" · "), WIDTH), MARGIN, y + 11);
  font("bold", 8, MUTED);
  doc.text(fit(s.readAt, WIDTH), MARGIN, y + 16);
  y += 21;

  const w = WIDTH / s.figures.length;
  s.figures.forEach((f, i) => {
    const x = MARGIN + i * w;
    doc.setDrawColor(LINE);
    doc.setLineWidth(0.2);
    doc.rect(x, y, w, 17);
    font("normal", 7, MUTED);
    doc.text(fit(f.label, w - 4), x + 2, y + 4.5);
    font("bold", 10);
    doc.text(fit(f.value, w - 4), x + 2, y + 10);
    font("normal", 6.5, MUTED);
    (doc.splitTextToSize(clean(f.under), w - 4) as string[]).slice(0, 2).forEach((line, n) => doc.text(line, x + 2, y + 13.2 + n * 2.7));
  });
  y += 20;
  for (const line of s.lines) sentence(line, 8.5, INK);
  for (const line of s.warnings) sentence(line, 8.5, AMBER);

  const heading = (text: string) => {
    y += 3;
    room(18);
    font("bold", 10);
    doc.text(clean(text), MARGIN, y + 3.5);
    y += 6;
  };
  heading("Box costs");
  for (const c of s.costs) {
    if (room(ROW_H)) font("normal", 8.5);
    font("normal", 8.5);
    doc.text(fit(c.cost, 80), MARGIN + 2, y + 3.6);
    figure(c.amount, MARGIN + 120, y + 3.6, 36, 8.5);
    font("normal", 8.5, MUTED);
    figure(c.value, MARGIN + WIDTH - 2, y + 3.6, 50, 8.5);
    y += ROW_H;
    doc.setDrawColor(LINE);
    doc.setLineWidth(0.1);
    doc.line(MARGIN, y, MARGIN + WIDTH, y);
  }

  const xs = COLUMNS.map((_, i) => MARGIN + COLUMNS.slice(0, i).reduce((sum, c) => sum + c.width, 0));
  const tableHead = () => {
    doc.setFillColor(HEAD);
    doc.rect(MARGIN, y, WIDTH, 6, "F");
    font("bold", 7, MUTED);
    COLUMNS.forEach((c, i) => (c.right ? doc.text(clean(c.head), xs[i]! + c.width - 1, y + 4, { align: "right" }) : doc.text(clean(c.head), xs[i]! + 1, y + 4)));
    y += 6;
  };
  const tableRow = (r: Parameters<(typeof COLUMNS)[number]["of"]>[0], style: "normal" | "bold", colour: string, from = 0) => {
    if (room(ROW_H)) tableHead();
    font(style, 7.5, colour);
    COLUMNS.forEach((c, i) => {
      const text = c.of(r);
      if (c.right) figure(text, xs[i]! + c.width - 1, y + 3.6, c.width - 2, 7.5);
      else if (i >= from) doc.text(fit(text, c.width - 2), xs[i]! + 1, y + 3.6);
    });
    y += ROW_H;
    doc.setDrawColor(LINE);
    doc.setLineWidth(0.1);
    doc.line(MARGIN, y, MARGIN + WIDTH, y);
  };
  heading("Earnings by shipment");
  tableHead();
  for (const r of s.rows) tableRow(r, "normal", r.grey ? MUTED : INK);
  // The total's words take the customer's column too.
  tableRow(s.total, "bold", INK, 1);
  font("bold", 7.5);
  doc.text(fit(s.total.shipment, COLUMNS[0]!.width + COLUMNS[1]!.width - 2), MARGIN + 1, y - ROW_H + 3.6);
  if (s.rows.some((r) => r.grey)) {
    y += 1;
    sentence("In grey: cancelled or Short-shipped, listed and not counted.", 7.5, MUTED);
  }
  return doc;
}

/** Makes the PDF in the browser and hands it over as a download; false when it was made without the font files, for the message to say so (NO_FONT_WORDS). */
export async function downloadEarningsPdf(s: EarningsSheet, fileName: string): Promise<boolean> {
  const fonts = await Promise.all([fontFile("/fonts/DejaVuSans.ttf"), fontFile("/fonts/DejaVuSans-Bold.ttf")]).then(
    ([regular, bold]) => ({ regular, bold }),
    () => undefined,
  );
  buildEarningsPdf(s, fonts).save(`${fileName}.pdf`);
  return !!fonts;
}
