import { jsPDF } from "jspdf";
import { fontFile } from "@/lib/pdfFonts";
import { oneLine, twoLines } from "@/lib/loadListPdf";
import type { Schedule, ScheduleRow } from "./schedule";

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
/** The columns with their widths, and what each says of a sailing; the documents' only where a sailing has such a cut-off. */
const columnsOf = (s: Schedule): { head: string; width: number; of: (r: ScheduleRow) => string }[] => {
  const docs = s.withDocuments;
  return [
    { head: "Sailing", width: docs ? 40 : 52, of: (r) => r.sailing },
    { head: "Cargo in by", width: docs ? 32 : 38, of: (r) => r.cutoff },
    ...(docs ? [{ head: "Documents by", width: 32, of: (r: ScheduleRow) => r.documents }] : []),
    { head: "Departure", width: docs ? 21 : 27, of: (r) => r.departure },
    { head: "ETA", width: docs ? 21 : 27, of: (r) => r.eta },
    { head: "Available at hub", width: docs ? 34 : 36, of: (r) => r.atHub },
  ];
};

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
  // One line, cut with "..." when it would not fit (COL-2779): never off the page or cut unsaid.
  const fit = (v: string, width: number) => oneLine(clean(v), width, (t) => doc.getTextWidth(t));
  const font = (style: "normal" | "bold", size: number, colour = INK) => {
    doc.setFont(face, style);
    doc.setFontSize(size);
    doc.setTextColor(colour);
  };
  doc.setProperties({ title: toHelvetica(s.title) });
  font("bold", 16);
  // The customer reads it: a long name takes a second line, and a route as many as it needs - never without its port or hub.
  const title = twoLines(doc.splitTextToSize(clean(s.title), WIDTH) as string[]);
  title.forEach((line, n) => doc.text(line, MARGIN, MARGIN + 6 + n * 7));
  let y = MARGIN + 13 + (title.length - 1) * 7;
  if (s.route) {
    font("normal", 10);
    const route = doc.splitTextToSize(clean(s.route), WIDTH) as string[];
    route.forEach((line, n) => doc.text(line, MARGIN, y + n * 4.8));
    y += 6 + (route.length - 1) * 4.8;
  }
  font("normal", 8, MUTED);
  doc.text(clean(`As of ${s.madeOn}`), MARGIN, y);
  y += 7;
  const columns = columnsOf(s);
  const xs = columns.map((_, i) => MARGIN + columns.slice(0, i).reduce((sum, c) => sum + c.width, 0));
  doc.setFillColor(HEAD);
  doc.rect(MARGIN, y, WIDTH, 8, "F");
  font("bold", 7.5, MUTED);
  columns.forEach((c, i) => doc.text(clean(c.head.toUpperCase()), xs[i]! + 2, y + 5.2));
  y += 8;
  // Six columns take a smaller letter, so that a day with its hour is never cut.
  const size = s.withDocuments ? 8 : 9.5;
  font("normal", size);
  if (!s.rows.length) {
    doc.text(clean("No sailing open for booking at the moment."), MARGIN + 2, y + 6);
    y += 9;
  }
  for (const r of s.rows) {
    columns.forEach((c, i) => doc.text(fit(c.of(r), c.width - 3), xs[i]! + 2, y + 6));
    if (s.rowRoutes && r.route) {
      font("normal", 7.5, MUTED);
      const route = doc.splitTextToSize(clean(r.route), WIDTH - 4) as string[];
      route.forEach((line, n) => doc.text(line, MARGIN + 2, y + 10.5 + n * 3.6));
      font("normal", size);
      y += 4 + (route.length - 1) * 3.6;
    }
    y += 9;
    doc.setDrawColor(LINE);
    doc.setLineWidth(0.15);
    doc.line(MARGIN, y, MARGIN + WIDTH, y);
  }
  font("normal", 8, MUTED);
  doc.text(doc.splitTextToSize(clean(s.note), WIDTH) as string[], MARGIN, y + 7);
  return doc;
}

/** Makes the schedule's PDF in the browser and hands it over as a download; false when it was made without the font files, for the message to say so (NO_FONT_WORDS). */
export async function downloadSchedulePdf(s: Schedule, fileName: string): Promise<boolean> {
  const fonts = await Promise.all([fontFile("/fonts/DejaVuSans.ttf"), fontFile("/fonts/DejaVuSans-Bold.ttf")]).then(
    ([regular, bold]) => ({ regular, bold }),
    () => undefined,
  );
  buildSchedulePdf(s, fonts).save(`${fileName}.pdf`);
  return !!fonts;
}
