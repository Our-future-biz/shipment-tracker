import { jsPDF } from "jspdf";
import { fontFile } from "@/lib/pdfFonts";
import { oneLine, twoLines } from "@/lib/loadListPdf";
import { scheduleWords, type Schedule, type ScheduleRow } from "./schedule";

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
  const words = scheduleWords(s).columns;
  return [
    { head: words.sailing, width: docs ? 40 : 52, of: (r) => r.sailing },
    { head: words.cutoff, width: docs ? 32 : 38, of: (r) => r.cutoff },
    ...(docs ? [{ head: words.documents, width: 32, of: (r: ScheduleRow) => r.documents }] : []),
    { head: words.departure, width: docs ? 21 : 27, of: (r) => r.departure },
    { head: words.eta, width: docs ? 21 : 27, of: (r) => r.eta },
    { head: words.atHub, width: docs ? 34 : 36, of: (r) => r.atHub },
  ];
};

const toHelvetica = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[–—]/g, "-").replace(/→/g, "->").replace(/[^ -~ -ÿ]/g, "?");

const PAGE_BOTTOM = 297 - MARGIN;

/** One service's schedule, or those of several one under another (Council Outlay 19, S5): the day once on top, each with its own route and footnote. */
export function buildSchedulePdf(schedules: Schedule | readonly Schedule[], fonts?: { regular: string; bold: string }): jsPDF {
  const list = Array.isArray(schedules) ? (schedules as readonly Schedule[]) : [schedules as Schedule];
  const s = list[0]!;
  const several = list.length > 1;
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
  const split = (v: string, width: number) => doc.splitTextToSize(clean(v), width) as string[];
  const heading = several ? scheduleWords(s).all : s.title;
  doc.setProperties({ title: toHelvetica(heading) });
  font("bold", 16);
  // The customer reads it: a long name takes a second line, and a route as many as it needs - never without its port or hub.
  const title = twoLines(split(heading, WIDTH));
  title.forEach((line, n) => doc.text(line, MARGIN, MARGIN + 6 + n * 7));
  let y = MARGIN + 13 + (title.length - 1) * 7;
  const room = (height: number) => {
    if (y + height <= PAGE_BOTTOM) return false;
    doc.addPage();
    y = MARGIN;
    return true;
  };
  const route = (v: string) => {
    font("normal", 10);
    const lines = split(v, WIDTH);
    lines.forEach((line, n) => doc.text(line, MARGIN, y + n * 4.8));
    y += 6 + (lines.length - 1) * 4.8;
  };
  const asOf = () => {
    font("normal", 8, MUTED);
    doc.text(clean(scheduleWords(s).asOf(s.madeOn)), MARGIN, y);
    y += 7;
  };
  const table = (part: Schedule) => {
    const columns = columnsOf(part);
    const xs = columns.map((_, i) => MARGIN + columns.slice(0, i).reduce((sum, c) => sum + c.width, 0));
    const head = () => {
      doc.setFillColor(HEAD);
      doc.rect(MARGIN, y, WIDTH, 8, "F");
      font("bold", 7.5, MUTED);
      columns.forEach((c, i) => doc.text(clean(c.head.toUpperCase()), xs[i]! + 2, y + 5.2));
      y += 8;
    };
    head();
    // Six columns take a smaller letter, so that a day with its hour is never cut.
    const size = part.withDocuments ? 8 : 9.5;
    font("normal", size);
    if (!part.rows.length) {
      doc.text(clean(scheduleWords(part).none), MARGIN + 2, y + 6);
      y += 9;
    }
    for (const r of part.rows) {
      font("normal", 7.5, MUTED);
      const own = part.rowRoutes && r.route ? split(r.route, WIDTH - 4) : [];
      if (room(9 + (own.length ? 4 + (own.length - 1) * 3.6 : 0))) head();
      font("normal", size);
      columns.forEach((c, i) => doc.text(fit(c.of(r), c.width - 3), xs[i]! + 2, y + 6));
      if (own.length) {
        font("normal", 7.5, MUTED);
        own.forEach((line, n) => doc.text(line, MARGIN + 2, y + 10.5 + n * 3.6));
        y += 4 + (own.length - 1) * 3.6;
      }
      y += 9;
      doc.setDrawColor(LINE);
      doc.setLineWidth(0.15);
      doc.line(MARGIN, y, MARGIN + WIDTH, y);
    }
    font("normal", 8, MUTED);
    const note = split(part.note, WIDTH);
    room(7 + (note.length - 1) * 3.6);
    doc.text(note, MARGIN, y + 7);
    y += 7 + (note.length - 1) * 3.6;
  };
  if (!several) {
    if (s.route) route(s.route);
    asOf();
    table(s);
    return doc;
  }
  asOf();
  for (const part of list) {
    font("bold", 12);
    const name = twoLines(split(part.service || part.title, WIDTH));
    // A service starts on a page that takes its name, its route and its first sailing.
    room(40 + name.length * 5.5);
    font("bold", 12);
    name.forEach((line, n) => doc.text(line, MARGIN, y + 5 + n * 5.5));
    y += 11 + (name.length - 1) * 5.5;
    if (part.route) route(part.route);
    table(part);
    y += 9;
  }
  return doc;
}

/** Makes the schedule's PDF in the browser and hands it over as a download; false when it was made without the font files, for the message to say so (NO_FONT_WORDS). */
export async function downloadSchedulePdf(s: Schedule | readonly Schedule[], fileName: string): Promise<boolean> {
  const fonts = await Promise.all([fontFile("/fonts/DejaVuSans.ttf"), fontFile("/fonts/DejaVuSans-Bold.ttf")]).then(
    ([regular, bold]) => ({ regular, bold }),
    () => undefined,
  );
  buildSchedulePdf(s, fonts).save(`${fileName}.pdf`);
  return !!fonts;
}
