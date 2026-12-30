import type Anthropic from "@anthropic-ai/sdk";
import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { askAi, MODEL, replyText } from "../lib/anthropic";
import { pdfProblem } from "../lib/fileProblem";
import { needsPassword, opensAsPdf, extractTextFromPdf, isImageType } from "../lib/pdf";
import { asSentence, LOCKED_PDF, readableMediaType } from "../lib/readableFile";
import { textReadingUsable } from "../lib/fields";
import { filterExtracted, parseFirstObjectFromResponse, parseJsonFromResponse, parseJsonObjectFromResponse, SHIPMENT_DOCUMENT_FIELDS, BOOKING_FIELDS, INVOICE_FIELDS, INVOICE_HEADER_FIELDS, QUOTE_FIELDS, CUSTOMS_FIELDS, TRACKING_FIELDS } from "../lib/fields";
import { SHIPMENT_PROMPT, BOOKING_PROMPT, INVOICE_PROMPT, INVOICE_HEADER_PROMPT, QUOTE_PROMPT, CUSTOMS_PROMPT, TRACKING_PROMPT } from "../lib/prompts";
import { normalizeQuoteFields, quoteWarnings } from "../lib/quoteFields";
import { cleanReading, noticeDates, settleFreightMode, settleInvoiceNet } from "../lib/readValues";
import { withInvoiceLines } from "../lib/invoiceLines";
import { applyTradeDirection, QUOTE_DESTINATION_LABELS } from "../lib/tradeDirection";
import type { ExtractionResult } from "../interfaces/interfaces";
import { canonicalizeRecords, resolveGeo } from "./places.service";
import { isSeaMode } from "../../../lib/geo/carrierPorts";

// The model only returns useful keys when told the exact field names to use;
// filterExtracted() then keeps only exact matches, so the list must be injected.
function withFieldList(systemPrompt: string, validFields: string[]): string {
  return `${systemPrompt}\n\nFields to extract (use these EXACT key names as JSON keys):\n${validFields
    .map((f) => `- "${f}"`)
    .join("\n")}`;
}

// Build the media content block for a file: PDFs must use a "document" block,
// images use an "image" block (Anthropic rejects application/pdf as an image).
function mediaBlock(fileBase64: string, mediaType: string): Anthropic.ContentBlockParam {
  if (mediaType === "application/pdf") {
    return {
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: fileBase64 },
    };
  }
  return {
    type: "image",
    source: {
      type: "base64",
      media_type: mediaType as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
      data: fileBase64,
    },
  };
}

/** What a reply read, and whether it was cut off: past its token limit, or no JSON object at all. */
interface Reply {
  extracted: Record<string, string>;
  cut: boolean;
}

/**
 * The fields of a reply. A reply that ran past max_tokens ends mid-JSON, so nothing of it can be
 * read: it counts as cut, as does one that holds no JSON object.
 */
function replyFields(response: Anthropic.Message, validFields: string[]): Reply {
  const parsed = parseJsonObjectFromResponse(replyText(response));
  const cut = response.stop_reason === "max_tokens" || !parsed;
  return { extracted: parsed ? filterExtracted(parsed, validFields) : {}, cut };
}

async function extractViaVision(
  fileBase64: string,
  mediaType: string,
  systemPrompt: string,
  validFields: string[],
  userPrompt: string,
  maxTokens = 2048,
  /** What to answer when the AI refuses the file itself (askAi's badFile). */
  badFile?: string,
): Promise<Reply> {
  const response = await askAi({
    model: MODEL,
    max_tokens: maxTokens,
    system: withFieldList(systemPrompt, validFields),
    messages: [{
      role: "user",
      content: [mediaBlock(fileBase64, mediaType), { type: "text", text: userPrompt }],
    }],
  }, "document reading", badFile);
  return replyFields(response, validFields);
}

// A PDF the AI refuses that opens and has no password: nothing more is known of it, and trying again never helps.
const REFUSED_PDF = "The AI cannot read this PDF: it may be damaged or too long. Print the pages needed to a new PDF and read that one.";

// The most of a document's text one reading takes (about 30 pages, some 30,000 tokens): what is past it is
// told (textCut), never dropped in silence. At 15,000 characters the total of a long invoice was cut off.
export const MAX_DOCUMENT_TEXT = 100_000;

async function extractViaText(
  documentText: string,
  systemPrompt: string,
  validFields: string[],
  userPrompt: string,
  maxTokens = 2048,
): Promise<Reply> {
  const response = await askAi({
    model: MODEL,
    max_tokens: maxTokens,
    system: withFieldList(systemPrompt, validFields),
    messages: [{
      role: "user",
      content: `${userPrompt}\n\n---\n${documentText.slice(0, MAX_DOCUMENT_TEXT)}\n---\n\nReturn ONLY a JSON object with the extracted fields.`,
    }],
  }, "text reading");
  return replyFields(response, validFields);
}

/**
 * What a reading asks for instead when its reply is cut off: the same document read for less (an
 * invoice's header without its charge rows), so a long document still gives what fits.
 */
export interface ShorterReading {
  systemPrompt: string;
  validFields: string[];
  maxTokens: number;
}

/** A reading through `ask`, read again the shorter way when its reply is cut off; `shortened` says it was. */
async function readWithin(
  ask: (systemPrompt: string, validFields: string[], maxTokens: number) => Promise<Reply>,
  reading: ShorterReading,
  shorter?: ShorterReading,
): Promise<{ extracted: Record<string, string>; shortened: boolean }> {
  const first = await ask(reading.systemPrompt, reading.validFields, reading.maxTokens);
  if (!first.cut || !shorter) return { extracted: first.extracted, shortened: false };
  const again = await ask(shorter.systemPrompt, shorter.validFields, shorter.maxTokens);
  return { extracted: again.extracted, shortened: true };
}

/** A reading of a document, saying whether it was read again the shorter way (see readWithin). */
async function readDocument(
  fileBase64: string,
  fileName: string,
  systemPrompt: string,
  validFields: string[],
  userPrompt: string,
  maxTokens = 2048,
  /** Fields a reading of the PDF's text layer must find to be kept; without them the page is read as an image. */
  requiredFields: string[] = [],
  shorter?: ShorterReading,
): Promise<ExtractionResult & { shortened: boolean }> {
  const reading = { systemPrompt, validFields, maxTokens };
  // A picture named otherwise, a broken one or another type is said for what it is: the AI would only refuse it.
  const mediaType = readableMediaType(fileBase64, fileName);
  const viaVision = (prompt: string, fields: string[], tokens: number) => extractViaVision(fileBase64, mediaType, prompt, fields, userPrompt, tokens);

  // Image files → go straight to vision
  if (isImageType(mediaType)) {
    const { extracted, shortened } = await readWithin(viaVision, reading, shorter);
    return { extracted, fieldCount: Object.keys(extracted).length, method: "vision", fileName, shortened };
  }

  // PDF → try text extraction first
  const buffer = Buffer.from(fileBase64, "base64");
  const pdfText = await extractTextFromPdf(buffer);

  if (pdfText.length >= 20) {
    const viaText = (prompt: string, fields: string[], tokens: number) => extractViaText(pdfText, prompt, fields, userPrompt, tokens);
    const { extracted, shortened } = await readWithin(viaText, reading, shorter);
    // A scan may carry only a stamp as text (a recipient's "REF NO."): the document itself is the image.
    if (textReadingUsable(extracted, requiredFields)) {
      return { extracted, fieldCount: Object.keys(extracted).length, method: "text", fileName, shortened, ...(pdfText.length > MAX_DOCUMENT_TEXT ? { textCut: true } : {}) };
    }
  }

  // Fallback: send PDF as image to vision (Claude can read PDFs directly)
  const viaPdf = (prompt: string, fields: string[], tokens: number) => extractViaVision(fileBase64, mediaType, prompt, fields, userPrompt, tokens, REFUSED_PDF);
  const { extracted, shortened } = await readWithin(viaPdf, reading, shorter).catch(async (err: unknown) => {
    // The AI refuses a damaged PDF as it does a locked one: which of them it is, is told apart here. Only a
    // refusal is: an AI that is down, busy or slow says nothing of the file, and is answered as unavailable.
    if (!(err instanceof APIError && err.code === ErrCode.InvalidArgument)) throw err;
    if (!(await opensAsPdf(fileBase64))) throw APIError.invalidArgument(asSentence(pdfProblem(fileBase64)));
    throw (await needsPassword(fileBase64)) ? APIError.invalidArgument(LOCKED_PDF) : err;
  });
  return { extracted, fieldCount: Object.keys(extracted).length, method: "vision", fileName, shortened };
}

export async function extractFromDocument(
  fileBase64: string,
  fileName: string,
  systemPrompt: string,
  validFields: string[],
  userPrompt: string,
  maxTokens = 2048,
  /** Fields a reading of the PDF's text layer must find to be kept; without them the page is read as an image. */
  requiredFields: string[] = [],
): Promise<ExtractionResult> {
  const read = await readDocument(fileBase64, fileName, systemPrompt, validFields, userPrompt, maxTokens, requiredFields);
  const { shortened: _shortened, ...result } = read;
  return result;
}

// ─── Public API (called by controllers) ──────────────────────────

// Places and countries come back in the database's form (see places.service).
async function withCanonicalPlaces(result: Promise<ExtractionResult>): Promise<ExtractionResult> {
  const done = await result;
  await canonicalizeRecords([done.extracted]);
  return done;
}

/** A reading with its dates and figures in one form (lib/readValues), saying which of them to look at. */
function cleaned(done: ExtractionResult): ExtractionResult {
  const notes = cleanReading(done.extracted);
  return { ...done, fieldCount: Object.keys(done.extracted).length, ...notes };
}

/** A notice's reading: what is no clear day in it is said, as the days are offered one by one and not typed over. */
function asNotice(done: ExtractionResult): ExtractionResult {
  const read = cleaned(done);
  const warnings = [...(read.warnings ?? []), ...noticeDates(read.extracted)];
  return { ...read, ...(warnings.length ? { warnings } : {}) };
}

/** A document read into a shipment: how it travels first, as the places are looked up by it. */
async function asShipment(done: ExtractionResult): Promise<ExtractionResult> {
  settleFreightMode(done.extracted);
  await canonicalizeRecords([done.extracted]);
  applyTradeDirection(done.extracted);
  return cleaned(done);
}

// What the places of a quote mean, as the quote page's own inquiry import asks for them: a quote's
// origin and destination become the shipment's POL and POD.
const QUOTE_PLACE_ROLES: Record<string, string> = {
  Origin: "origin: port or place the cargo leaves from",
  Destination: "destination: port or place the cargo goes to",
};

// A customer's request comes back in the forms a Sales quote stores (lib/quoteFields), its places
// in the database's form. What matches no place stays as read; the screens flag it.
async function asQuoteFields(done: ExtractionResult): Promise<ExtractionResult> {
  const extracted = normalizeQuoteFields(done.extracted);
  const warnings = quoteWarnings(done.extracted, extracted);
  const labels = Object.keys(QUOTE_PLACE_ROLES).filter((label) => extracted[label]);
  // By sea a carrier code is named as its port; by air or road it is the airport (mock council S4-2).
  const places = await resolveGeo(
    labels.map((label) => ({ text: extracted[label]!, kind: "place" as const, role: QUOTE_PLACE_ROLES[label] })),
    { sea: isSeaMode(extracted["Freight Mode"]) },
  );
  labels.forEach((label, i) => {
    if (places[i]) extracted[label] = places[i]!;
  });
  applyTradeDirection(extracted, QUOTE_DESTINATION_LABELS);
  return { ...done, extracted, fieldCount: Object.keys(extracted).length, ...(warnings.length ? { warnings } : {}) };
}

export async function extractShipmentFromFile(fileBase64: string, fileName: string): Promise<ExtractionResult> {
  return asShipment(await extractFromDocument(fileBase64, fileName, SHIPMENT_PROMPT, SHIPMENT_DOCUMENT_FIELDS, "Extract all shipping data from this document."));
}

// Room for an invoice's charge rows. One that lists more than fit is read again for its header
// alone, so its total, number and vendor still come through and it is posted by its total.
const INVOICE_MAX_TOKENS = 8000;
const INVOICE_HEADER_READING: ShorterReading = { systemPrompt: INVOICE_HEADER_PROMPT, validFields: INVOICE_HEADER_FIELDS, maxTokens: 2048 };

/** An invoice's reading with its rows apart, saying when they were too many to read. */
function asInvoice({ shortened, ...result }: ExtractionResult & { shortened: boolean }): ExtractionResult {
  const unsettled = settleInvoiceNet(result.extracted);
  const done = cleaned(withInvoiceLines(result));
  const warnings = [...unsettled, ...(done.warnings ?? [])];
  const read = { ...done, ...(warnings.length ? { warnings } : {}) };
  return shortened ? { ...read, invoiceLinesSkipped: true } : read;
}

export async function extractInvoiceFromFile(fileBase64: string, fileName: string): Promise<ExtractionResult> {
  return asInvoice(
    await readDocument(fileBase64, fileName, INVOICE_PROMPT, INVOICE_FIELDS, "Extract invoice/cost data from this document.", INVOICE_MAX_TOKENS, ["total_amount"], INVOICE_HEADER_READING),
  );
}

export async function extractQuoteFromFile(fileBase64: string, fileName: string): Promise<ExtractionResult> {
  return asQuoteFields(
    await extractFromDocument(fileBase64, fileName, QUOTE_PROMPT, QUOTE_FIELDS, "Extract the customer's request from this document."),
  );
}

export async function extractBookingFromFile(fileBase64: string, fileName: string): Promise<ExtractionResult> {
  return cleaned(
    await withCanonicalPlaces(
      extractFromDocument(fileBase64, fileName, BOOKING_PROMPT, BOOKING_FIELDS, "Extract the booking details from this booking confirmation."),
    ),
  );
}

export async function extractTrackingFromFile(fileBase64: string, fileName: string): Promise<ExtractionResult> {
  return asNotice(await extractFromDocument(fileBase64, fileName, TRACKING_PROMPT, TRACKING_FIELDS, "Extract what this notice says about the cargo."));
}

export async function extractCustomsFromFile(fileBase64: string, fileName: string): Promise<ExtractionResult> {
  // The default room: a scan read as an image takes more of it than the few fields suggest.
  return cleaned(await extractFromDocument(fileBase64, fileName, CUSTOMS_PROMPT, CUSTOMS_FIELDS, "Extract the MRN number and shipment data from this customs document."));
}

// A customer's e-mail, with its signature and the mail it answers, is longer than a line of shipping data.
const MAX_TEXT = 1500;
export const MAX_QUOTE_TEXT = 6000;

export async function extractFromTextByDestination(text: string, destination: string): Promise<ExtractionResult> {
  const maxLength = destination === "quote" || destination === "tracking" ? MAX_QUOTE_TEXT : MAX_TEXT;
  if (text.length > maxLength) throw APIError.invalidArgument(`text must be at most ${maxLength} characters`);
  let systemPrompt: string;
  let fields: string[];
  let userPrompt: string;

  switch (destination) {
    case "invoicing":
      systemPrompt = INVOICE_PROMPT;
      fields = INVOICE_FIELDS;
      userPrompt = "Extract invoice/cost data from this text:";
      break;
    case "customs":
      systemPrompt = CUSTOMS_PROMPT;
      fields = CUSTOMS_FIELDS;
      userPrompt = "Extract the MRN number and shipment data from this text:";
      break;
    case "booking":
      systemPrompt = BOOKING_PROMPT;
      fields = BOOKING_FIELDS;
      userPrompt = "Extract the booking details from this booking confirmation:";
      break;
    case "tracking":
      systemPrompt = TRACKING_PROMPT;
      fields = TRACKING_FIELDS;
      userPrompt = "Extract what this notice says about the cargo:";
      break;
    case "quote":
      systemPrompt = QUOTE_PROMPT;
      fields = QUOTE_FIELDS;
      userPrompt = "Extract the customer's request from this text:";
      break;
    default:
      systemPrompt = SHIPMENT_PROMPT;
      fields = SHIPMENT_DOCUMENT_FIELDS;
      userPrompt = "Extract shipping data from this text:";
      break;
  }

  const viaText = (prompt: string, validFields: string[], tokens: number) => extractViaText(text, prompt, validFields, userPrompt, tokens);
  if (destination === "invoicing") {
    const { extracted, shortened } = await readWithin(viaText, { systemPrompt, validFields: fields, maxTokens: INVOICE_MAX_TOKENS }, INVOICE_HEADER_READING);
    return asInvoice({ extracted, fieldCount: 0, method: "text", fileName: "(text input)", shortened });
  }
  const { extracted } = await viaText(systemPrompt, fields, 2048);
  const done: ExtractionResult = { extracted, fieldCount: 0, method: "text", fileName: "(text input)" };
  if (destination === "quote") return asQuoteFields(done);
  if (fields === SHIPMENT_DOCUMENT_FIELDS) return asShipment(done);
  if (destination === "tracking") return asNotice(done);
  await canonicalizeRecords([extracted]);
  return cleaned(done);
}

// For pipeline: classify pages (each page is its own PDF/image document block)
// The file each page came from, for the classifier: a name like "CHV229738-MBL.pdf" is a strong hint.
// Numbered as the classifier sees the pages - 1 to n in this request - not by their place in the upload.
function fileHints(pages: Array<{ fileName?: string }>): string {
  const named = pages.flatMap((p, i) => (p.fileName ? [`- page ${i + 1}: ${p.fileName}`] : []));
  if (!named.length) return "";
  return `Files the pages come from:\n${named.join("\n")}\n\n`;
}

/** What the classifier says a page is: its type, and on a House B/L the B/L number printed on it ("" when none). */
export interface PageClass {
  /** The page's number in the pre-alert: the pageNum it was sent with */
  page: number;
  type: string;
  ref: string;
  /** On a manifest page: the House B/L numbers it lists. */
  houseBols?: string[];
  /** On an invoice or a packing list (`ref` is then its own number): who sells, who buys and the House B/L number printed on it; left out when not read. */
  seller?: string;
  buyer?: string;
  houseBol?: string;
}

/** The six kinds of page, however the model words them. */
const PAGE_KINDS: [RegExp, string][] = [
  [/^(?:HBL|HOUSE)/, "HBL"],
  [/^(?:MBL|MASTER)|SEA_?WAYBILL/, "MBL"],
  [/MANIFEST/, "MANIFEST"],
  [/PACKING/, "PACKING_LIST"],
  [/INVOICE|PRO_?FORMA/, "INVOICE"],
  [/^(?:SKIP|OTHER|BLANK|COVER|TERMS|NONE)/, "SKIP"],
];

// A page of a kind the pre-alert has none of (an "AWB") is read as a House B/L, as one with no kind given:
// looked over by a person, where a page left out would be a shipment nobody misses.
function pageKind(value: unknown): string {
  const word = typeof value === "string" ? value.trim().toUpperCase().replace(/[^A-Z]+/g, "_") : "";
  return PAGE_KINDS.find(([name]) => name.test(word))?.[1] ?? "HBL";
}

const textOrNumber = (value: unknown): string => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");

/** A page number as the model gives it: 3 or "3". Anything else names no page. */
function pageNumberOf(value: unknown): number | null {
  if (typeof value === "number") return Number.isInteger(value) ? value : null;
  if (typeof value === "string" && /^[0-9]+$/.test(value.trim())) return Number(value.trim());
  return null;
}

/**
 * The class of every page sent, matched to the reply by the page number the model gives (1 to n,
 * as the request numbers them) - never by place in the list, so a reply that leaves a page out,
 * repeats one or lists them out of order moves no other page's type or House B/L number. A page
 * the reply does not name is read as a House B/L, the most common kind.
 */
export function classesByPage(pages: Array<{ pageNum: number }>, reply: unknown): PageClass[] {
  const named = new Map<number, Record<string, unknown>>();
  for (const item of Array.isArray(reply) ? reply : []) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const page = pageNumberOf(entry.page);
    // The first answer for a page counts; one repeated later is not read over it.
    if (page !== null && !named.has(page)) named.set(page, entry);
  }
  return pages.map((p, i) => {
    const entry = named.get(i + 1);
    const type = pageKind(entry?.type);
    const listed = type === "MANIFEST" && Array.isArray(entry?.refs) ? entry.refs.map(textOrNumber).filter(Boolean) : [];
    const paper = type === "INVOICE" || type === "PACKING_LIST" ? { seller: textOrNumber(entry?.seller), buyer: textOrNumber(entry?.buyer), houseBol: textOrNumber(entry?.hbl) } : {};
    return {
      page: p.pageNum,
      type,
      ref: textOrNumber(entry?.ref),
      ...(listed.length ? { houseBols: listed } : {}),
      ...Object.fromEntries(Object.entries(paper).filter(([, value]) => value)),
    };
  });
}

export async function classifyPages(
  pages: Array<{ pageNum: number; base64: string; mediaType: string; fileName?: string }>,
): Promise<PageClass[]> {
  const pageBlocks: Anthropic.ContentBlockParam[] = pages.map((p) => mediaBlock(p.base64, p.mediaType));

  const response = await askAi({
    model: MODEL,
    // Room for the House B/L numbers of several full manifest pages.
    max_tokens: 8192,
    messages: [{
      role: "user",
      content: [
        ...pageBlocks,
        {
          type: "text",
          text: `These are ${pages.length} pages from a shipping document, in order. Classify EACH page.\n\n${fileHints(pages)}Types:\n- MANIFEST: Cargo manifest/list showing multiple shipments in blocks\n- HBL: House Bill of Lading for one shipment, issued by a freight forwarder / NVOCC on its own letterhead (often "House Bill of Lading", FIATA FBL), naming the actual exporter as shipper and the actual importer as consignee — including its continuation/rider pages and a rated or unrated copy; also a House Air Waybill (HAWB)\n- MBL: Master Bill of Lading, issued by the ocean carrier (the shipping line's name as carrier, a SCAC code, the carrier's B/L number), often a sea waybill, "data freight receipt" or express release; its shipper and consignee are usually forwarders, consolidators or agents, and it may list one cargo line or many (a consolidation) for whole containers — including its continuation pages and copies; also a Master Air Waybill (MAWB) issued by an airline. A file named as an MBL / master B/L holds MBL pages unless a page plainly is something else\n- INVOICE: Commercial invoice, pro-forma invoice\n- PACKING_LIST: Packing list, packing specification\n- SKIP: Terms & conditions, blank pages, fax/e-mail cover sheets, signatures, anything without shipment data\n\nFor every HBL page also give "ref": the House B/L number printed on it (e.g. "CHI/BRV/V01035"), exactly as printed, or "" if none is visible. A continuation page of the same HBL carries the same ref.\nFor every MANIFEST page also give "refs": the House B/L number of each shipment listed on it, exactly as printed, never the master B/L number; [] if it prints none.\nFor every INVOICE and PACKING_LIST page also give "ref": the invoice's or packing list's own number, "seller": the company that sells or sends the goods, "buyer": the company that buys or receives them, and "hbl": the House B/L number if the page prints one - each exactly as printed on that page, or "" if it is not there. Never fill them in from another page.\n\nReturn ONLY a JSON array with one object per page, in order: [{"page": 1, "type": "HBL", "ref": "CHI/BRV/V01035"}, ...]\nNo markdown.`,
        },
      ],
    }],
  }, "page classification");

  // A reply cut off, or naming no page, says nothing of them: every one would be read as a House B/L.
  const reply = parseJsonFromResponse(replyText(response));
  const entries: unknown[] = Array.isArray(reply) ? reply : [reply];
  if (response.stop_reason === "max_tokens" || !entries.some((e) => pageNumberOf((e as { page?: unknown } | null)?.page) !== null)) {
    log.error("extraction: the pages could not be sorted", { stopReason: response.stop_reason, pages: pages.length });
    throw APIError.unavailable("The pages of this pre-alert could not be sorted. Please try again, or read it in smaller parts.");
  }
  return classesByPage(pages, entries);
}

/** What a reading of pages gave: its record, and whether its reply could be read at all. */
export interface PagesReading {
  /** The record read; null when the reply holds none of the fields. */
  extracted: Record<string, string> | null;
  /** The reply ran past its token limit or holds no JSON: nothing could be read of it, which is not the same as pages without the fields. */
  cut: boolean;
}

/**
 * ONE record read from pages sent together - the pages of one House B/L, or of the Master B/L - or
 * null when the reply holds none of the fields: an empty answer is nothing read, not a shipment.
 * The reply is read as one object, so a "[3]" inside a value is not taken for the whole reply; one
 * that still splits the document into a list gives its first object. A reply cut off or without JSON
 * is said (`cut`), so the caller can tell it from pages that hold none of the fields.
 */
export async function extractFromPages(
  pages: Array<{ base64: string; mediaType: string }>,
  systemPrompt: string,
  userPrompt: string,
  validFields: string[],
  maxTokens = 8192,
): Promise<PagesReading> {
  const pageBlocks: Anthropic.ContentBlockParam[] = pages.map((p) => mediaBlock(p.base64, p.mediaType));

  const response = await askAi({
    model: MODEL,
    max_tokens: maxTokens,
    system: withFieldList(systemPrompt, validFields),
    messages: [{
      role: "user",
      content: [
        ...pageBlocks,
        { type: "text", text: userPrompt },
      ],
    }],
  }, "pre-alert reading");

  const parsed = parseFirstObjectFromResponse(replyText(response));
  const extracted = parsed ? filterExtracted(parsed, validFields) : {};
  const cut = response.stop_reason === "max_tokens" || !parsed;
  if (cut) log.warn("extraction: a reply on pages was cut off or held no JSON", { stopReason: response.stop_reason, pages: pages.length });
  return { extracted: Object.keys(extracted).length > 0 ? extracted : null, cut };
}
