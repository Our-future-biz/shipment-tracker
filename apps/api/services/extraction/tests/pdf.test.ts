import { describe, expect, it, vi } from "vitest";
import { PDFDocument, PDFHexString, StandardFonts } from "pdf-lib";

// The PDF helpers log through Encore, which needs its runtime outside `encore test`: stubbed, as
// the other extraction tests do.
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));

import { extractTextFromPdf, mergePagesToPdf, needsPassword, opensAsPdf, ProtectedPdfError, splitPdfToPages, TooManyPagesError, unreadablePdf } from "../lib/pdf";

// A PDF of `count` pages, each page `width` points wide so the pages can be told apart.
async function pdf(widths: number[]): Promise<string> {
  const doc = await PDFDocument.create();
  for (const width of widths) doc.addPage([width, 800]);
  return doc.saveAsBase64();
}

const widths = async (base64: string) =>
  (await PDFDocument.load(Buffer.from(base64, "base64"))).getPages().map((p) => p.getWidth());

describe("splitPdfToPages", () => {
  it("refuses a PDF with more pages than may be split, saying how many it has", async () => {
    await expect(splitPdfToPages(await pdf([100, 200, 300, 400, 500]), 3)).rejects.toEqual(new TooManyPagesError(5));
    expect(await splitPdfToPages(await pdf([100, 200, 300]), 3)).toHaveLength(3);
  });

  // MJ30 #199: a House B/L read again was other bytes, so it was filed to its shipment twice.
  it("cuts and joins the same pages to the same bytes at any time", async () => {
    const file = await pdf([100, 200]);
    const cut = async () => {
      const pages = await splitPdfToPages(file);
      return [...pages, await mergePagesToPdf(pages.map((base64) => ({ base64, mediaType: "application/pdf" })))];
    };
    vi.useFakeTimers({ now: new Date("2026-12-01T10:00:00Z"), toFake: ["Date"] });
    try {
      const first = await cut();
      vi.setSystemTime(new Date("2026-12-02T11:30:00Z"));
      expect(await cut()).toEqual(first);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a PDF locked with a password", () => {
  // No library here writes one: the entry a locked PDF has, with keys no empty password opens.
  async function locked(): Promise<string> {
    const doc = await PDFDocument.load(Buffer.from(await pdf([100, 200]), "base64"));
    const key = (byte: string) => PDFHexString.of(byte.repeat(32));
    doc.context.trailerInfo.Encrypt = doc.context.register(doc.context.obj({ Filter: "Standard", V: 1, R: 2, O: key("41"), U: key("42"), P: -4 }));
    doc.context.trailerInfo.ID = doc.context.obj([key("43"), key("43")]);
    return Buffer.from(await doc.save({ useObjectStreams: false })).toString("base64");
  }

  it("is told from a damaged one, and is not split into garbled pages", async () => {
    const file = await locked();
    expect(await opensAsPdf(file)).toBe(true);
    expect(await needsPassword(file)).toBe(true);
    expect(await unreadablePdf(file)).toBe("locked");
    expect(await unreadablePdf(Buffer.from("%PDF-1.4 broken").toString("base64"))).toBe("damaged");
    await expect(splitPdfToPages(file)).rejects.toThrow(ProtectedPdfError);
    expect(await needsPassword(await pdf([100]))).toBe(false);
    expect(await needsPassword(Buffer.from("%PDF-1.4 broken").toString("base64"))).toBe(false);
  });
});

describe("a PDF that is merely unusual", () => {
  it("passes: bytes before its header, its end cut off, a broken table of its parts", async () => {
    const whole = Buffer.from(await pdf([100, 200]), "base64");
    const doc = await PDFDocument.load(whole);
    const plain = Buffer.from(await doc.save({ useObjectStreams: false }));
    const text = plain.toString("latin1");
    const files = [whole, Buffer.concat([Buffer.from("X-Mail: scan\r\n\r\n"), plain]), plain.subarray(0, text.lastIndexOf("startxref")), Buffer.from(text.replace(/startxref\n\d+/, "startxref\n9"), "latin1")];
    for (const file of files) expect(await unreadablePdf(file.toString("base64"))).toBeNull();
  });
});

describe("mergePagesToPdf", () => {
  it("joins the pages of one House B/L into one PDF, in order", async () => {
    const pages = await splitPdfToPages(await pdf([100, 200, 300, 400]));
    const merged = await mergePagesToPdf([pages[2], pages[1]].map((base64) => ({ base64, mediaType: "application/pdf" })));
    expect(await widths(merged)).toEqual([300, 200]);
  });

  it("refuses a page it can't put into a PDF", async () => {
    await expect(mergePagesToPdf([{ base64: "AAAA", mediaType: "image/webp" }])).rejects.toThrow();
  });
});

describe("extractTextFromPdf", () => {
  // DR30, fault 30: the page footers the library adds made a scan look as if it had text, and it was read twice.
  it("returns only the document's own text, without the library's page footers", async () => {
    expect(await extractTextFromPdf(Buffer.from(await pdf([300, 300]), "base64"))).toBe("");
    const doc = await PDFDocument.create();
    doc.addPage([300, 300]).drawText("REF NO. 12", { x: 20, y: 200, font: await doc.embedFont(StandardFonts.Helvetica) });
    expect(await extractTextFromPdf(Buffer.from(await doc.save()))).toBe("REF NO. 12");
  });
});
