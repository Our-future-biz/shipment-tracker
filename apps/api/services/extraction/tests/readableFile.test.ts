import { PDFDocument } from "pdf-lib";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const takeOff = vi.hoisted(() => vi.fn());
const chargeReading = vi.hoisted(() => vi.fn(() => takeOff));
const read = vi.hoisted(() => vi.fn(async () => ({ extracted: {}, fieldCount: 0, method: "text", fileName: "" })));
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_options: unknown, handler: unknown) => handler }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1" }) }));
vi.mock("../lib/readingBudget", () => ({ chargeReading }));
vi.mock("../services/extraction.service", () => ({
  extractBookingFromFile: read,
  extractCustomsFromFile: read,
  extractInvoiceFromFile: read,
  extractQuoteFromFile: read,
  extractShipmentFromFile: read,
  extractTrackingFromFile: read,
}));

import { APIError } from "encore.dev/api";
import { MAX_AI_PICTURE_BYTES } from "../../../lib/aiPicture";
import { extractBooking } from "../controllers/extractBooking.controller";
import { extractCustoms } from "../controllers/extractCustoms.controller";
import { extractDocument } from "../controllers/extractDocument.controller";
import { extractInvoice } from "../controllers/extractInvoice.controller";
import { extractQuote } from "../controllers/extractQuote.controller";
import { extractTracking } from "../controllers/extractTracking.controller";
import { readableMediaType } from "../lib/readableFile";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ";
const BROKEN_PDF = Buffer.from("%PDF-1.7\n").toString("base64");
let PDF = "";

beforeAll(async () => {
  const doc = await PDFDocument.create();
  doc.addPage();
  PDF = await doc.saveAsBase64();
});

beforeEach(() => {
  chargeReading.mockClear();
  takeOff.mockClear();
  read.mockClear();
});

// CU30-2473, 2475: a .docx was answered as a document with nothing in it, and took a page of the hourly limit.
describe("a file that can't be read", () => {
  const readers = { extractBooking, extractCustoms, extractDocument, extractInvoice, extractQuote, extractTracking };

  it.each(Object.entries(readers))("is refused by %s before it is counted", async (_name, reader) => {
    await expect(reader({ fileBase64: "UEsDBA==", fileName: "a.docx" })).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining("only PDF, JPG and PNG") });
    expect(chargeReading).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it.each(Object.entries(readers))("is refused by %s before it is counted when it is a damaged PDF", async (_name, reader) => {
    await expect(reader({ fileBase64: BROKEN_PDF, fileName: "a.pdf" })).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining("damaged") });
    expect(chargeReading).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it("is taken off the count when only the AI could tell, a failed reading is not", async () => {
    read.mockRejectedValueOnce(APIError.invalidArgument("The PDF is damaged"));
    await expect(extractCustoms({ fileBase64: PDF, fileName: "a.pdf" })).rejects.toThrow("damaged");
    expect(takeOff).toHaveBeenCalledTimes(1);
    read.mockRejectedValueOnce(APIError.unavailable("busy"));
    await expect(extractCustoms({ fileBase64: PDF, fileName: "a.pdf" })).rejects.toThrow("busy");
    expect(takeOff).toHaveBeenCalledTimes(1);
  });

  // A picture of `bytes` bytes, a PNG by its own first bytes.
  const pngOf = (bytes: number) => Buffer.concat([Buffer.from(PNG, "base64"), Buffer.alloc(bytes - Buffer.from(PNG, "base64").length)]).toString("base64");

  it.each(Object.entries(readers))("is refused by %s before it is counted when it is a picture larger than the AI takes", async (_name, reader) => {
    await expect(reader({ fileBase64: pngOf(MAX_AI_PICTURE_BYTES + 1), fileName: "scan.png" })).rejects.toMatchObject({
      code: "invalid_argument",
      message: "The picture is larger than 7 MB, the most the AI takes - save it smaller (a lower resolution or a JPG), or as a PDF",
    });
    expect(chargeReading).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it("reads a picture of exactly the most the AI takes", async () => {
    const picture = pngOf(MAX_AI_PICTURE_BYTES);
    await extractDocument({ fileBase64: picture, fileName: "scan.png" });
    expect(chargeReading).toHaveBeenCalledWith("u1", 1);
    expect(read).toHaveBeenCalledWith(picture, "scan.png");
  });

  it("counts one that can", async () => {
    await extractCustoms({ fileBase64: PDF, fileName: "jsd.pdf" });
    expect(chargeReading).toHaveBeenCalledWith("u1", 1);
    expect(read).toHaveBeenCalledWith(PDF, "jsd.pdf");
  });

  it("is judged by its own bytes too", () => {
    expect(readableMediaType(PDF, "JSD.PDF")).toBe("application/pdf");
    expect(readableMediaType(PNG, "photo.jpg")).toBe("image/png");
    expect(() => readableMediaType(PNG, "photo.pdf")).toThrow("It is a picture, not a PDF");
    expect(() => readableMediaType("aGVsbG8=", "scan.png")).toThrow("damaged");
    expect(() => readableMediaType(PDF, "noextension")).toThrow("only PDF, JPG and PNG");
  });
});
