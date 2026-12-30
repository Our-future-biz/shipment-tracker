import { randomUUID } from "node:crypto";
import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { shipments as shipmentsService } from "~encore/clients";
import { classifyPages, extractFromPages, type PageClass } from "./extraction.service";
import { splitPdfToPages, detectMediaType, mergePagesToPdf, ProtectedPdfError, TooManyPagesError } from "../lib/pdf";
import { MBL_FIELDS, SHIPMENT_DOCUMENT_FIELDS } from "../lib/fields";
import { MASTER_JOB_PROMPT, MBL_PROMPT } from "../lib/prompts";
import { applyTradeDirection } from "../lib/tradeDirection";
import { groupHblPages, normalizeHblRef } from "../lib/hblGroups";
import { groupPapers } from "../lib/paperGroups";
import { cleanReading, settleFreightMode } from "../lib/readValues";
import { canonicalizeRecords, readBySea } from "./places.service";
import { chargeReading } from "../lib/readingBudget";
import type { PrepareResult, ExtractMblResult, ExtractHblResult, HblDocument, PipelineFile, ReadingMadeAlready, SkippedFile } from "../interfaces/interfaces";
import type { ReadingMatches } from "../../shipments/interfaces/interfaces";
import { billOfLadingKey } from "../../../lib/billOfLading";
import { fileProblem, pdfProblem } from "../lib/fileProblem";

interface PipelinePage {
  pageNum: number;
  /** The uploaded file the page came from, and the page's number in it. */
  fileName: string;
  filePageNum: number;
  type: string;
  /** House B/L number read on an HBL page, or an invoice's or packing list's own; "" when none. */
  ref: string;
  /** Read on an invoice or packing list (PageClass). */
  seller?: string;
  buyer?: string;
  houseBol?: string;
  base64: string;
  mediaType: string;
}

/** Who started a session; only they can continue it. */
export interface SessionOwner {
  companyId: string;
  userId: string;
}

type MblRead = Pick<ExtractMblResult, "mblInfo" | "document" | "unreadPages" | "ambiguousDates" | "warnings">;

interface PipelineSession {
  owner: SessionOwner;
  pages: PipelinePage[];
  mblInfo: Record<string, string> | null;
  // The pages were charged once, when the pre-alert was prepared: each part is read once too. Asked
  // again (a retried request, a second click), the part answers what it read, without another call.
  // A part still being read is shared by whoever asks for it meanwhile. One the AI failed on is read
  // again, and only then charged again: `failed` holds those parts ("mbl", or a House B/L's index).
  mbl: Promise<MblRead> | null;
  hblBatches: Map<number, Promise<ExtractHblResult>>;
  // What each House B/L of a batch gave, so a batch that failed on one is not read again whole.
  hblReads: Map<number, Record<string, string> | null>;
  failed: Set<"mbl" | number>;
  /** The House B/L numbers the manifest pages list, as printed. */
  manifestHouseBols: string[];
  shipments: Record<string, string>[];
  fileName: string;
  createdAt: number;
}

// Sessions live in this process's memory: they are lost on a restart and not shared between
// instances, so the pipeline assumes one API instance (and a restart means uploading again).
const sessions = new Map<string, PipelineSession>();
const SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes
const BATCH_SIZE = 3;
// Classify at most this many pages per vision call to keep requests bounded.
const CLASSIFY_CHUNK = 8;
// Bounds on what one upload may cost and what the sessions may hold in memory: pages per
// pre-alert, live sessions per user (a new one drops the user's oldest), pages held in all.
export const MAX_PAGES = 200;
const MAX_SESSIONS_PER_USER = 3;
const MAX_PAGES_HELD = 2000;

// Makes room for a new session of `newPages` pages: the owner keeps at most 2 older sessions,
// and the oldest sessions of anyone go while all would hold more than MAX_PAGES_HELD pages.
function makeRoom(owner: SessionOwner, newPages: number) {
  // A Map iterates in insertion order: oldest first.
  const mine = [...sessions].filter(([, session]) => ownsSession(session, owner));
  for (const [id] of mine.slice(0, Math.max(0, mine.length - (MAX_SESSIONS_PER_USER - 1)))) sessions.delete(id);
  let held = [...sessions.values()].reduce((n, session) => n + session.pages.length, 0);
  for (const [id, session] of sessions) {
    if (held + newPages <= MAX_PAGES_HELD) break;
    sessions.delete(id);
    held -= session.pages.length;
  }
}

function cleanup() {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.createdAt > SESSION_TTL_MS) {
      sessions.delete(id);
    }
  }
}

export const ownsSession = (session: { owner: SessionOwner }, who: SessionOwner): boolean =>
  session.owner.companyId === who.companyId && session.owner.userId === who.userId;

// Another user's (or company's) session is reported exactly like a missing one.
function getSessionOrThrow(sessionId: string, who: SessionOwner): PipelineSession {
  cleanup();
  const session = sessions.get(sessionId);
  if (!session || !ownsSession(session, who)) throw APIError.notFound("This reading has expired. Read the files again.");
  return session;
}

function getPagesByType(session: PipelineSession, type: string): PipelinePage[] {
  return session.pages.filter((p) => p.type === type);
}

// All files of one pre-alert go into a single session, so their pages are
// classified and extracted together and end up under one master job.
export async function prepare(files: PipelineFile[], owner: SessionOwner): Promise<PrepareResult> {
  const rawPages: { base64: string; mediaType: string; fileName: string; filePageNum: number }[] = [];
  const fileSummary: { fileName: string; pageCount: number }[] = [];
  const skippedFiles: SkippedFile[] = [];
  for (const { fileBase64, fileName } of files) {
    // A file that can't be read is left out and named: the others are read all the same (DR30, fault 23).
    const checked = fileProblem(fileBase64, detectMediaType(fileName));
    if ("reason" in checked) {
      skippedFiles.push({ fileName, reason: checked.reason });
      continue;
    }
    const { mediaType } = checked;
    // Split a multi-page PDF into one standalone PDF per page. Images stay as a
    // single page. This is what lets the pipeline traverse the WHOLE document.
    let filePages: { base64: string; mediaType: string }[] = [{ base64: fileBase64, mediaType }];
    if (mediaType === "application/pdf") {
      let pageB64s: string[];
      try {
        // Counted before it is split: the pages left of the pre-alert's limit.
        pageB64s = await splitPdfToPages(fileBase64, MAX_PAGES - rawPages.length);
      } catch (err) {
        if (err instanceof TooManyPagesError) throw APIError.invalidArgument(`A pre-alert can have at most ${MAX_PAGES} pages - please read it in smaller batches`);
        log.warn("pipeline: a PDF could not be opened", { error: err instanceof Error ? err.message : String(err) });
        skippedFiles.push({ fileName, reason: err instanceof ProtectedPdfError ? "the PDF is protected - print it to a new PDF and add that one" : pdfProblem(fileBase64) });
        continue;
      }
      if (pageB64s.length > 0) filePages = pageB64s.map((b) => ({ base64: b, mediaType: "application/pdf" }));
    }
    rawPages.push(...filePages.map((p, i) => ({ ...p, fileName, filePageNum: i + 1 })));
    fileSummary.push({ fileName, pageCount: filePages.length });
    if (rawPages.length > MAX_PAGES) {
      throw APIError.invalidArgument(`A pre-alert can have at most ${MAX_PAGES} pages - please read it in smaller batches`);
    }
  }
  if (rawPages.length === 0) {
    throw APIError.invalidArgument(`None of the files could be read: ${skippedFiles.map((f) => `${f.fileName} (${f.reason})`).join(", ")}`);
  }
  // Every page is read by Claude: counted against the user's hourly reading budget.
  const takeOff = chargeReading(owner.userId, rawPages.length);

  // Classify pages in chunks so we never send an unbounded request, each page's class taken by its
  // number (a reply that skips a page shifts no other). A chunk the AI does not answer ends the
  // reading as unavailable: its pages would be filed under guessed types, and every chunk after it
  // would wait out the same timeout before failing too. The pages it never sent are then taken off
  // the budget again, as no session holds them and trying again reads them all; those sent stay
  // counted, so a pre-alert the AI always fails on is still bounded by the hour (DR30, fault 3).
  const types: string[] = [];
  const refs: string[] = [];
  const parties: Pick<PageClass, "seller" | "buyer" | "houseBol">[] = [];
  const manifestHouseBols: string[] = [];
  let sent = 0;
  try {
    for (let i = 0; i < rawPages.length; i += CLASSIFY_CHUNK) {
      const chunk = rawPages
        .slice(i, i + CLASSIFY_CHUNK)
        .map((p, j) => ({ pageNum: i + j + 1, base64: p.base64, mediaType: p.mediaType, fileName: p.fileName }));
      sent += chunk.length;
      const classified = new Map((await classifyPages(chunk)).map((c) => [c.page, c]));
      for (const page of chunk) {
        // A page the classifier gave no class is read as a House B/L, the most common kind.
        const found = classified.get(page.pageNum);
        types.push(found?.type || "HBL");
        refs.push(found?.ref ?? "");
        parties.push({ seller: found?.seller, buyer: found?.buyer, houseBol: found?.houseBol });
        manifestHouseBols.push(...(found?.houseBols ?? []));
      }
    }
  } catch (err) {
    // Taken off whole and the pages sent charged again: they fit, as all of them did.
    takeOff();
    chargeReading(owner.userId, sent);
    throw err;
  }

  const sessionPages: PipelinePage[] = rawPages.map((p, i) => ({
    pageNum: i + 1,
    fileName: p.fileName,
    filePageNum: p.filePageNum,
    type: types[i] || "HBL",
    ref: refs[i] || "",
    ...parties[i],
    base64: p.base64,
    mediaType: p.mediaType,
  }));

  cleanup();
  makeRoom(owner, sessionPages.length);
  const sessionId = `pipe-${randomUUID()}`;
  const session: PipelineSession = {
    owner,
    pages: sessionPages,
    mblInfo: null,
    mbl: null,
    hblBatches: new Map(),
    hblReads: new Map(),
    failed: new Set(),
    manifestHouseBols,
    shipments: [],
    fileName: files.map((f) => f.fileName).join(", "),
    createdAt: Date.now(),
  };
  sessions.set(sessionId, session);

  const classification: Record<string, number> = { MANIFEST: 0, HBL: 0, MBL: 0, INVOICE: 0, PACKING_LIST: 0, SKIP: 0 };
  for (const page of sessionPages) {
    classification[page.type] = (classification[page.type] || 0) + 1;
  }

  const papers = groupPapers(sessionPages).map((p) => p.paper);
  return {
    sessionId,
    pageCount: sessionPages.length,
    classification,
    pages: sessionPages.map((p) => ({ pageNum: p.pageNum, fileName: p.fileName, type: p.type })),
    files: fileSummary,
    // Shipments to expect: HBL pages grouped by House B/L number.
    hblCount: groupHblPages(sessionPages).length,
    fileName: files.map((f) => f.fileName).join(", "),
    ...(skippedFiles.length ? { skippedFiles } : {}),
    ...(papers.length ? { papers } : {}),
    ...missingHouseBols(session),
  };
}

/**
 * The House B/L numbers a manifest lists that no House B/L of the pre-alert has, by the number on its pages or
 * the one read from them: those shipments are not made, so somebody must be told. Fewer as the houses are read.
 */
function missingHouseBols(session: PipelineSession): { missingHouseBols?: string[] } {
  const known = new Set(
    [
      ...getPagesByType(session, "HBL").map((p) => p.ref),
      ...session.shipments.flatMap((s) => [s[HOUSE_BOL], s["Personal Reference"]]),
      session.mblInfo?.[MASTER_BOL],
    ].map(normalizeHblRef),
  );
  const missing = new Map(session.manifestHouseBols.map((ref) => [normalizeHblRef(ref), ref] as const).filter(([key]) => key && !known.has(key)));
  return missing.size ? { missingHouseBols: [...missing.values()] } : {};
}

/**
 * Before the AI is asked again for a part it failed on, those pages are charged again: the charge made when the
 * pre-alert was prepared covers each part's first reading only (DR30, fault 3: a page asking without end cost nothing).
 */
function chargeAgain(session: PipelineSession, parts: { key: "mbl" | number; pages: number }[]): void {
  const pages = parts.filter((p) => session.failed.has(p.key)).reduce((n, p) => n + p.pages, 0);
  if (pages > 0) chargeReading(session.owner.userId, pages);
}

// What the company made from this pre-alert already (read and created before): asked of Shipments
// on every answer, as the user who reads, so a house created since shows too. When Shipments can't
// be asked the reading goes on without it (logged): a house is still never created twice, as
// Shipments refuses a second shipment of a House B/L (shipmentCreate's fromHouseBol).
async function madeAlready(houseBols: string[], masterBol: string): Promise<ReadingMatches | null> {
  if (!houseBols.some((h) => billOfLadingKey(h)) && !billOfLadingKey(masterBol)) return { shipments: [], masterJob: null };
  try {
    return await shipmentsService._internalReadingMatches({ houseBols: houseBols.filter((h) => billOfLadingKey(h)), masterBol });
  } catch (err) {
    log.warn("pipeline: what the pre-alert made already could not be read", { error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

/** The pages of an invoice or packing list of the pre-alert as a file of its own. No AI reads them again. */
export async function readPaper(sessionId: string, index: number, who: SessionOwner): Promise<HblDocument> {
  const found = groupPapers(getSessionOrThrow(sessionId, who).pages)[index];
  if (!found) throw APIError.notFound("The pre-alert has no such invoice or packing list");
  const { documentType, number } = found.paper;
  const document = await hblDocument(found.pages, number && `${documentType} ${number}`);
  if (!document) throw APIError.failedPrecondition(`The ${documentType.toLowerCase()} could not be cut out of ${found.paper.sourceFileName}: add it on the shipment's Documents tab`);
  return document;
}

const HOUSE_BOL = "House BoL Number";
const MASTER_BOL = "Master BoL Number";

/** The live master job that has the Master B/L already, or null. */
async function existingMasterJob(mblInfo: Record<string, string> | null): Promise<ReadingMadeAlready | null> {
  const masterJob = mblInfo ? (await madeAlready([], mblInfo[MASTER_BOL] ?? ""))?.masterJob : null;
  return masterJob ? { id: masterJob.id, number: masterJob.mczNumber } : null;
}

/**
 * The Master B/L the houses read name, when they agree on one: every house names one, and the same
 * B/L. "" when one names none or two differ. Mock test run F3: a pre-alert of a manifest and House
 * B/Ls, with no Master B/L page, made its master job without the B/L, so a second read found none.
 * Review of system-22: a house naming none no longer leaves the others' B/L to one house (a misread
 * B/L on one House B/L filed every house under another consolidation). The web's copy
 * (documents/_lib/preAlertMadeAlready) follows the same rule.
 */
export function housesMasterBol(shipments: Record<string, string>[]): string {
  const named = shipments.map((s) => (s[MASTER_BOL] ?? "").trim());
  return named.length > 0 && named.every((b) => billOfLadingKey(b)) && new Set(named.map(billOfLadingKey)).size === 1 ? named[0] : "";
}

/**
 * The live master job of the Master B/L the houses of the batch answered agree on, when no Master B/L
 * number was read (else extractMbl answers it). Review of system-22: by the batch's own houses, not
 * every house read so far - the web takes it from batch 0's answer with batch 0's houses in hand, also
 * when the reading is started again after a later batch (naming another B/L) was read.
 */
async function housesMasterJob(session: PipelineSession, houses: Record<string, string>[]): Promise<ReadingMadeAlready | null> {
  if (billOfLadingKey(session.mblInfo?.[MASTER_BOL])) return null;
  const masterBol = housesMasterBol(houses);
  return masterBol ? existingMasterJob({ [MASTER_BOL]: masterBol }) : null;
}

/** For each shipment read: the live shipment that has its House B/L already, or null. */
export async function existingHouses(shipments: Record<string, string>[]): Promise<(ReadingMadeAlready | null)[]> {
  const houseBols = shipments.map((s) => s[HOUSE_BOL] ?? "");
  const found = (await madeAlready(houseBols, ""))?.shipments ?? [];
  const byKey = new Map(found.map((m) => [billOfLadingKey(m.houseBol), m]));
  return houseBols.map((h) => {
    const m = billOfLadingKey(h) ? byKey.get(billOfLadingKey(h)) : undefined;
    if (!m) return null;
    const { masterJob, cancelled } = m;
    return {
      id: m.shipmentId,
      number: m.jobNumber,
      ...(masterJob ? { masterJob: { id: masterJob.id, number: masterJob.mczNumber, masterBol: masterJob.masterBolNumber } } : {}),
      ...(cancelled ? { cancelled } : {}),
    };
  });
}

export async function extractMbl(sessionId: string, who: SessionOwner): Promise<ExtractMblResult> {
  const session = getSessionOrThrow(sessionId, who);
  if (getPagesByType(session, "MBL").length === 0) {
    return { mblInfo: null, message: "No MBL pages found" };
  }
  if (!session.mbl) {
    session.mbl = readMbl(session);
    // One that failed is read again when it is asked for again.
    session.mbl.catch(() => (session.mbl = null));
  }
  const read = await session.mbl;
  return { ...read, existingMasterJob: await existingMasterJob(read.mblInfo) };
}

async function readMbl(session: PipelineSession): Promise<MblRead> {
  const mblPages = getPagesByType(session, "MBL");
  const pages = mblPages.slice(0, MBL_PAGES_READ).map((p) => ({ base64: p.base64, mediaType: p.mediaType }));
  chargeAgain(session, [{ key: "mbl", pages: pages.length }]);
  let mblInfo: Record<string, string> | null;
  try {
    const read = await extractFromPages(
      pages,
      MBL_PROMPT,
      `These ${pages.length} page(s) are one Master Bill of Lading. Return a single JSON object with the fields that are on it.`,
      MBL_FIELDS,
      4096,
    );
    // A reply cut off or without JSON read nothing of the pages: failed, so it is read again when asked again,
    // and not kept for the session as a Master B/L without details.
    if (read.cut) throw APIError.unavailable("The AI's answer was cut off or could not be read. Please try again.");
    // Null when nothing was read from them: no Master B/L details to share with the House B/Ls.
    mblInfo = read.extracted;
  } catch (err) {
    session.failed.add("mbl");
    throw err;
  }
  const notes = mblInfo ? cleanReading(mblInfo) : {};
  if (mblInfo) {
    settleBolMode(mblInfo);
    // A bill of lading is by sea: a carrier code is its port (mock council S4-2). An air waybill's is its airport.
    await canonicalizeRecords([mblInfo], { sea: bySeaUnlessSaid(mblInfo) });
    applyTradeDirection(mblInfo);
  }
  session.mblInfo = mblInfo;
  const document = mblInfo ? await hblDocument(mblPages, mblInfo[MASTER_BOL]) : null;
  return { mblInfo, ...(document ? { document } : {}), ...(mblPages.length > pages.length ? { unreadPages: mblPages.length - pages.length } : {}), ...notes };
}

// A consolidation's Master B/L runs its containers and cargo lines over many pages, its totals on the last
// (DR30, fault 20: past page 4 they were not read). More than this is told (unreadPages).
const MBL_PAGES_READ = 20;

const MBL_SHARED_KEYS = [
  "POL", "POD", "Vessel", "Voyage", "Estimated Departure", "Estimated Arrival",
  "Shipping line / Coloader", "Booking Number", "Load Type",
];

/**
 * Fills a House B/L's blanks from the Master B/L's page (already in the database's form) and works out its Trade
 * Direction after them, as it may have its POD only from there. The shipment is changed in place. Answers each label
 * changed so with what the House B/L itself gave ("" when nothing): the page may turn out to be another master job's.
 */
function fillFromMbl(shipment: Record<string, string>, mblInfo: Record<string, string> | null): Record<string, string> {
  const own = { ...shipment };
  applyTradeDirection(own);
  for (const key of MBL_SHARED_KEYS) {
    if (!shipment[key] && mblInfo?.[key]) shipment[key] = mblInfo[key];
  }
  applyTradeDirection(shipment);
  return Object.fromEntries(
    [...MBL_SHARED_KEYS, "Trade Direction"].filter((key) => (shipment[key] ?? "") !== (own[key] ?? "")).map((key) => [key, own[key] ?? ""]),
  );
}

// An air waybill's number: the airline's three digits and eight more ("020-1234 5675").
const AWB_NUMBER = /^\d{3}[\s-]?\d{4}\s?\d{4}$/;

/** How a B/L of a pre-alert travels, as the app names it: as read, else by air when its master number is an air waybill's. */
function settleBolMode(record: Record<string, string>): void {
  settleFreightMode(record);
  if (!record["Freight Mode"] && AWB_NUMBER.test((record[MASTER_BOL] ?? "").trim())) record["Freight Mode"] = "Air Freight";
}

/** Whether a B/L of a pre-alert goes by sea: it does unless it says otherwise. */
const bySeaUnlessSaid = (record: Record<string, string>): boolean => !record["Freight Mode"] || readBySea(record);

export async function extractHblBatch(sessionId: string, batchIndex: number, who: SessionOwner): Promise<ExtractHblResult> {
  const session = getSessionOrThrow(sessionId, who);
  // One entry per House B/L: all its pages (continuation pages, other copies) together.
  const hbls = groupHblPages(getPagesByType(session, "HBL"));
  const totalBatches = Math.ceil(hbls.length / BATCH_SIZE);

  if (batchIndex >= totalBatches) {
    return {
      shipments: [],
      documents: [],
      batchIndex,
      totalBatches,
      totalExtracted: session.shipments.length,
      done: true,
    };
  }

  // Read once: a batch asked for again answers what it read (no second paid call, no shipments twice), also
  // while it is still being read. One that failed is read again when it is asked for again.
  let reading = session.hblBatches.get(batchIndex);
  if (!reading) {
    reading = readHblBatch(session, hbls, batchIndex, totalBatches);
    session.hblBatches.set(batchIndex, reading);
    reading.catch(() => session.hblBatches.delete(batchIndex));
  }
  const read = await reading;
  return {
    ...read,
    totalExtracted: session.shipments.length,
    ...missingHouseBols(session),
    existing: await existingHouses(read.shipments),
    existingMasterJob: await housesMasterJob(session, read.shipments),
  };
}

/** What a House B/L is called when nothing could be read from it: its number, or its file and pages. */
const hblName = (pages: PipelinePage[]): string =>
  pages.find((p) => p.ref)?.ref || `${pages[0]?.fileName ?? ""} p. ${pages.map((p) => p.filePageNum).join(", ")}`;

async function readHblBatch(session: PipelineSession, hbls: PipelinePage[][], batchIndex: number, totalBatches: number): Promise<ExtractHblResult> {
  const from = batchIndex * BATCH_SIZE;
  const batch = hbls.slice(from, from + BATCH_SIZE);
  chargeAgain(session, batch.map((pages, i) => ({ key: from + i, pages: pages.length })).filter((p) => !session.hblReads.has(p.key)));
  // Every House B/L is waited for, also when one fails: what the others gave is kept for the next try.
  const answers = await Promise.allSettled(
    batch.map(async (pages, i) => {
      const key = from + i;
      const earlier = session.hblReads.get(key);
      if (earlier !== undefined) return earlier;
      // Only the record counts here: a House B/L nothing was read from, its reply cut off or not, is named among those not read (unreadHouseBols).
      const { extracted: shipment } = await extractFromPages(
        pages.map((p) => ({ base64: p.base64, mediaType: p.mediaType })),
        MASTER_JOB_PROMPT,
        pages.length === 1
          ? `This is one House Bill of Lading page = 1 shipment. Extract a single shipment object with fields: ${SHIPMENT_DOCUMENT_FIELDS.join(", ")}, and 'Personal Reference' (the House B/L number). Return one JSON object.`
          : `These ${pages.length} pages are ONE House Bill of Lading (continuation pages or copies of the same B/L) = 1 shipment. Combine them into a single shipment object with fields: ${SHIPMENT_DOCUMENT_FIELDS.join(", ")}, and 'Personal Reference' (the House B/L number). Return one JSON object.`,
        SHIPMENT_DOCUMENT_FIELDS,
        4096,
      );
      session.hblReads.set(key, shipment);
      return shipment;
    }),
  );
  answers.forEach((a, i) => {
    if (a.status === "rejected") session.failed.add(from + i);
  });
  const perHbl = answers.map((a) => {
    if (a.status === "rejected") throw a.reason;
    return a.value;
  });
  // At most one shipment per House B/L (extractFromPages reads one object), each with its own pages;
  // a House B/L nothing was read from makes none, and is named.
  const unreadHouseBols = batch.filter((_, i) => perHbl[i] === null).map(hblName);
  const read = await Promise.all(
    perHbl.map(async (shipment, i) => ({ shipment, document: shipment ? await hblDocument(batch[i]) : null })),
  );
  const found = read.filter((r): r is { shipment: Record<string, string>; document: HblDocument | null } => r.shipment !== null);
  const shipments = found.map((r) => r.shipment);
  const notes = shipments.map(cleanReading);

  for (const shipment of shipments) {
    settleBolMode(shipment);
    // A house goes as its Master B/L does when neither says it itself.
    if (!shipment["Freight Mode"] && session.mblInfo?.["Freight Mode"]) shipment["Freight Mode"] = session.mblInfo["Freight Mode"];
  }
  // One lookup for each kind: by sea a carrier code is a port, by air an airport.
  await canonicalizeRecords(shipments.filter(bySeaUnlessSaid), { sea: true });
  await canonicalizeRecords(shipments.filter((s) => !bySeaUnlessSaid(s)), { sea: false });

  const filledFromMbl = shipments.map((shipment) => fillFromMbl(shipment, session.mblInfo));

  session.shipments.push(...shipments);
  const done = batchIndex + 1 >= totalBatches;

  return {
    shipments,
    documents: found.map((r) => r.document),
    ...(filledFromMbl.some((filled) => Object.keys(filled).length > 0) ? { filledFromMbl } : {}),
    ...(notes.some((n) => n.ambiguousDates || n.warnings) ? { notes } : {}),
    ...(unreadHouseBols.length ? { unreadHouseBols } : {}),
    batchIndex,
    totalBatches,
    totalExtracted: session.shipments.length,
    done,
  };
}

/**
 * The pages of one House B/L (or of the Master B/L, `readNumber` its number) as a file of its own, to be saved to
 * the shipment (or master job) made from it: named after the B/L number as printed on it. Copies of the B/L sent in other uploaded files
 * go into the same file. A page that can't be put into a PDF leaves the shipment without one.
 */
async function hblDocument(pages: PipelinePage[], readNumber = ""): Promise<HblDocument | null> {
  const source = pages[0];
  if (!source) return null;
  try {
    const single = pages.length === 1;
    const fileBase64 = single ? source.base64 : await mergePagesToPdf(pages);
    const fileType = single ? source.mediaType : "application/pdf";
    const extension = fileType === "image/jpeg" ? ".jpg" : fileType === "image/png" ? ".png" : ".pdf";
    const number = (readNumber || (pages.find((p) => p.ref)?.ref ?? "")).trim().replace(/[\\/:*?"<>|]+/g, "-");
    const stem = source.fileName.replace(/\.[a-z0-9]+$/i, "");
    return {
      fileName: `${number || `${stem} p${pages.map((p) => p.filePageNum).join("-")}`}${extension}`,
      fileType,
      fileSize: Buffer.byteLength(fileBase64, "base64"),
      fileBase64,
      sourceFileName: [...new Set(pages.map((p) => p.fileName))].join(", "),
      pages: pages.map((p) => p.filePageNum),
    };
  } catch (err) {
    log.warn("pipeline: B/L pages could not be cut out", { error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}
