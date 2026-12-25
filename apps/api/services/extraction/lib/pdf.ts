import log from "encore.dev/log";
import { PasswordException, PDFParse } from "pdf-parse";
import { PDFDocument } from "pdf-lib";
import { drawablePng } from "../../../lib/drawablePng";

/** A PDF with more pages than may be split (splitPdfToPages `maxPages`): nothing was split. */
export class TooManyPagesError extends Error {
  constructor(readonly pageCount: number) {
    super(`The PDF has ${pageCount} pages`);
  }
}

/** A PDF protected against changes, or by a password: its pages, copied out one by one, come out blank or garbled. */
export class ProtectedPdfError extends Error {
  constructor() {
    super("The PDF is protected");
  }
}

// The same pages cut out again give the same bytes, so a document read twice is known as the one filed already: a new
// PDF would otherwise carry the moment it was made.
async function newPdf(): Promise<PDFDocument> {
  const doc = await PDFDocument.create();
  doc.setCreationDate(new Date(0));
  doc.setModificationDate(new Date(0));
  return doc;
}

// Split a multi-page PDF (base64) into an array of single-page PDFs (base64).
// Each page is a standalone PDF so it can be sent to Claude as its own document
// block, letting the pipeline classify and extract one page at a time. A PDF with more
// than `maxPages` pages is refused (TooManyPagesError) before any page is copied: splitting
// is the costly part, and a small file can hold tens of thousands of blank pages.
export async function splitPdfToPages(fileBase64: string, maxPages = Number.POSITIVE_INFINITY): Promise<string[]> {
  const bytes = Buffer.from(fileBase64, "base64");
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  if (src.isEncrypted) throw new ProtectedPdfError();
  const count = src.getPageCount();
  if (count > maxPages) throw new TooManyPagesError(count);
  const pages: string[] = [];
  for (let i = 0; i < count; i++) {
    const doc = await newPdf();
    const [page] = await doc.copyPages(src, [i]);
    doc.addPage(page);
    pages.push(await doc.saveAsBase64());
  }
  return pages;
}

/** Whether the PDF opens at all. */
export async function opensAsPdf(fileBase64: string): Promise<boolean> {
  try {
    return (await PDFDocument.load(Buffer.from(fileBase64, "base64"), { ignoreEncryption: true })).getPageCount() > 0;
  } catch {
    return false;
  }
}

/** Whether the PDF opens only with a password. */
export async function needsPassword(fileBase64: string): Promise<boolean> {
  try {
    await loadParser(Buffer.from(fileBase64, "base64"));
    return false;
  } catch (err) {
    return err instanceof PasswordException;
  }
}

/**
 * Why no reading can help a PDF, or null when one may: it opens only with a password, or not at all. The quick
 * reader is asked first and mends most faults; only what it can't open is tried with the other one.
 */
export async function unreadablePdf(fileBase64: string): Promise<"locked" | "damaged" | null> {
  try {
    await loadParser(Buffer.from(fileBase64, "base64"));
    return null;
  } catch (err) {
    if (err instanceof PasswordException) return "locked";
    return (await opensAsPdf(fileBase64)) ? null : "damaged";
  }
}

async function loadParser(buffer: Buffer): Promise<PDFParse> {
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  // pdf-parse v2 types mark load() as private but it's the public API
  await (parser as unknown as { load(): Promise<void> }).load();
  return parser;
}

// Join pages (single-page PDFs, or JPG/PNG images) into one PDF (base64), in the given
// order. Used to keep the pages of one House B/L together as its own document.
export async function mergePagesToPdf(pages: { base64: string; mediaType: string }[]): Promise<string> {
  const doc = await newPdf();
  for (const { base64, mediaType } of pages) {
    // A copy of its own: pdf-lib reads a small JPEG from the start of the memory a Buffer shares.
    const bytes = new Uint8Array(Buffer.from(base64, "base64"));
    if (mediaType === "application/pdf") {
      const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
      for (const page of await doc.copyPages(src, src.getPageIndices())) doc.addPage(page);
    } else if (mediaType === "image/jpeg" || mediaType === "image/png") {
      const png = mediaType === "image/png" ? await drawablePng(bytes) : null;
      if (mediaType === "image/png" && !png) throw new Error("The PNG page is damaged");
      const image = png ? await doc.embedPng(png) : await doc.embedJpg(bytes);
      doc.addPage([image.width, image.height]).drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
    } else {
      throw new Error(`A ${mediaType} page can't be put into a PDF`);
    }
  }
  return doc.saveAsBase64();
}

export async function extractTextFromPdf(buffer: Buffer): Promise<string> {
  try {
    const parser = await loadParser(buffer);
    // Without the "-- 1 of 2 --" the library ends each page with: on a scan that would be all its text.
    const result = await parser.getText({ pageJoiner: "" });
    return (result.text || "").trim();
  } catch (err) {
    // No text layer to read (scanned or damaged PDF): the caller falls back to reading it as images.
    log.warn("pdf: text extraction failed", { error: err instanceof Error ? err.message : String(err) });
    return "";
  }
}

export function detectMediaType(fileName: string): string {
  const ext = fileName.toLowerCase().split(".").pop() || "";
  switch (ext) {
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    case "pdf":
      return "application/pdf";
    default:
      return "application/octet-stream";
  }
}

export function isImageType(mediaType: string): boolean {
  return mediaType.startsWith("image/");
}

export function isPdfType(mediaType: string): boolean {
  return mediaType === "application/pdf";
}
