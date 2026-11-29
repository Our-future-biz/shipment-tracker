import { jsPDF } from "jspdf";
import { fontFile } from "@/lib/pdfFonts";
import { SCHEDULE_NOTE, type Schedule } from "./schedule";

// The schedule to send as a PDF (Owl Council 2, S11): A4 upright, the service and route on top, one
// row per sailing - each with its own route under it when the sailings take different ones. Made in
// the browser; in a face with Czech letters when its files load.

const PAGE_W = 210;
const MARGIN = 15;
const WIDTH = PAGE_W - 2 * MARGIN;
const INK = "#0f172a";
const MUTED = "#64748b";
const LINE = "#cbd5e1";
const HEAD = "#eef2ff";
const COLUMNS = ["Sailing", "Cut-off", "Departure", "ETA", "Available at hub"] as const;
const WIDTHS = [60, 28, 28, 28, 36] as const;

const toHelvetica = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[–—]/g, "-").replace(/→/g, "->").replace(/[^ -~ -ÿ]/g, "?");

export function buildSchedulePdf(s: Schedule, fonts?: { regular: string; bold: string }): jsPDF {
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
  const font = (style: "normal" | "bold", size: number, colour = INK) => {
    doc.setFont(face, style);
    doc.setFontSize(size);
    doc.setTextColor(colour);
  };
  doc.setProperties({ title: toHelvetica(s.title) });
  font("bold", 16);
  doc.text(clean(s.title), MARGIN, MARGIN + 6);
  let y = MARGIN + 13;
  if (s.route) {
    font("normal", 10);
    doc.text(clean(s.route), MARGIN, y);
    y += 6;
  }
  font("normal", 8, MUTED);
  doc.text(clean(`As of ${s.madeOn}`), MARGIN, y);
  y += 7;
  const xs = WIDTHS.reduce<number[]>((acc, w, i) => [...acc, (acc[i - 1] ?? MARGIN) + (i > 0 ? WIDTHS[i - 1]! : 0)], []);
  doc.setFillColor(HEAD);
  doc.rect(MARGIN, y, WIDTH, 8, "F");
  font("bold", 7.5, MUTED);
  COLUMNS.forEach((c, i) => doc.text(clean(c.toUpperCase()), xs[i]! + 2, y + 5.2));
  y += 8;
  font("normal", 9.5);
  if (!s.rows.length) {
    doc.text(clean("No sailing open for booking at the moment."), MARGIN + 2, y + 6);
    y += 9;
  }
  for (const r of s.rows) {
    [r.sailing, r.cutoff, r.departure, r.eta, r.atHub].forEach((v, i) => doc.text(doc.splitTextToSize(clean(v), WIDTHS[i]! - 3)[0] ?? "", xs[i]! + 2, y + 6));
    if (s.rowRoutes && r.route) {
      font("normal", 7.5, MUTED);
      doc.text(doc.splitTextToSize(clean(r.route), WIDTH - 4)[0] ?? "", MARGIN + 2, y + 10.5);
      font("normal", 9.5);
      y += 4;
    }
    y += 9;
    doc.setDrawColor(LINE);
    doc.setLineWidth(0.15);
    doc.line(MARGIN, y, MARGIN + WIDTH, y);
  }
  font("normal", 8, MUTED);
  doc.text(doc.splitTextToSize(clean(SCHEDULE_NOTE), WIDTH) as string[], MARGIN, y + 7);
  return doc;
}

/** Makes the schedule's PDF in the browser and hands it over as a download. */
export async function downloadSchedulePdf(s: Schedule, fileName: string): Promise<void> {
  const fonts = await Promise.all([fontFile("/fonts/DejaVuSans.ttf"), fontFile("/fonts/DejaVuSans-Bold.ttf")]).then(
    ([regular, bold]) => ({ regular, bold }),
    () => undefined,
  );
  buildSchedulePdf(s, fonts).save(`${fileName}.pdf`);
}
