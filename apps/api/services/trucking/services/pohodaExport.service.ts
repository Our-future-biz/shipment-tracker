import { createHash, randomUUID } from "node:crypto";
import { APIError } from "encore.dev/api";
import { businessDay, isRealYmd } from "../../../lib/businessDate";
import { encodeWindows1250 } from "../../../lib/pohoda";
import type { Actor } from "../../../lib/rbac";
import { isUuid } from "../../../lib/uuid";
import { inTx } from "../db/db";
import { haulierInvoiceRepository } from "../repositories/haulierInvoice.repository";
import type { FileDownload } from "../interfaces/interfaces";
import type { HaulierPohodaExport, HaulierPohodaExportItem, PohodaExportSkipped } from "../interfaces/haulierInvoice.interfaces";
import type { PohodaNotExported } from "../interfaces/haulierInvoice.interfaces";
import { buildReceivedXml, DO_NOT_PAY_SCREENING, receivedFileName, receivedProblem, type ReceivedDoc, type ReceivedParty } from "../lib/pohodaReceived";
import { isScreeningHit } from "../../../lib/screening";
import { screeningsOf } from "./screeningRead";
import { requireManager } from "../lib/roles";
import { userName } from "../lib/users";
import { eurRate } from "./rate.service";
import { haulierOf, ourCompany } from "./transportOrder.service";

// Approved haulier invoices and credit notes to Pohoda as received documents (Owl Council 3, D13): a manager chooses
// the DUZP days; what went in an earlier export is left out unless asked for again; the file is kept with the
// export, so "Download again" gives the same bytes. The invoices are matched and approved in Trucking first - this
// only hands them to the accounts.

export const MAX_EXPORT_DOCUMENTS = 2000;
const MAX_DAYS = 366;
const CONTENT_TYPE = "application/xml; charset=windows-1250";

const daysFrom = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const czDay = (day: string) => `${Number(day.slice(8, 10))}. ${Number(day.slice(5, 7))}. ${day.slice(0, 4)}`;

export const POHODA_EXPORT_RACE = "Another export to Pohoda took some of these documents in the same moment: no file was made. Look at the list of exports, and export again only what is still missing";

/** At most this many documents not in Pohoda yet are listed in the export dialog. */
const MAX_NOT_EXPORTED = 500;
const dayOf = (inv: { duzp: string | null; issueDate: string }) => inv.duzp ?? inv.issueDate;
const listed = (numbers: string[]) => `${numbers.slice(0, 10).join(", ")}${numbers.length > 10 ? ` and ${numbers.length - 10} more` : ""}`;

/**
 * `includeEarlier` (on unless false; Test Council S11-04): approved documents with a DUZP before `from` that never went
 * in an export are taken into this file too - an invoice approved after its month was exported would otherwise reach
 * Pohoda only if someone thought to export that month again.
 */
export async function exportToPohoda(actor: Actor, input: { from?: unknown; to?: unknown; includeExported?: unknown; includeEarlier?: unknown }): Promise<HaulierPohodaExport> {
  requireManager(actor.role, "export haulier invoices to Pohoda");
  const companyId = actor.companyID;
  const from = typeof input.from === "string" ? input.from.trim() : "";
  const to = typeof input.to === "string" ? input.to.trim() : "";
  if (!isRealYmd(from) || !isRealYmd(to)) throw APIError.invalidArgument("Choose the first and the last DUZP day of the export");
  if (from > to) throw APIError.invalidArgument("The first day is after the last one");
  if (daysFrom(from, to) >= MAX_DAYS) throw APIError.invalidArgument("At most a year in one file: choose a shorter period");
  if (from > businessDay(new Date())) throw APIError.invalidArgument("Choose a period that has begun");
  const includeExported = input.includeExported === true;
  const period = `${czDay(from)} – ${czDay(to)}`;

  const inPeriod = await haulierInvoiceRepository.approvedForExport(companyId, from, to, MAX_EXPORT_DOCUMENTS + 1);
  const late = input.includeEarlier === false ? [] : await haulierInvoiceRepository.approvedNotExported(companyId, from, MAX_EXPORT_DOCUMENTS + 1);
  const lateIds = new Set(late.map((s) => s.invoice.id));
  // A shorter period does not help against too many late ones (Review 3, minor 5).
  if (late.length > MAX_EXPORT_DOCUMENTS) {
    throw APIError.invalidArgument(`More than ${MAX_EXPORT_DOCUMENTS} approved documents from before ${czDay(from)} were never exported: untick “Take them into this file” and export their months first`);
  }
  const stored = [...late, ...inPeriod];
  if (stored.length > MAX_EXPORT_DOCUMENTS) throw APIError.invalidArgument(`More than ${MAX_EXPORT_DOCUMENTS} approved haulier invoices from ${period}: choose a shorter period`);
  if (!stored.length) throw APIError.failedPrecondition(`No haulier invoice or credit note with its DUZP from ${period} is approved: there is nothing to export`);
  // The sanctions screening of the hauliers still to be paid (Test Council S10-02): a hit found after the approval does not
  // keep the received invoice out of the books, but its document says not to pay it.
  const screenings = await screeningsOf([...new Set(stored.filter((s) => s.invoice.kind !== "CREDIT_NOTE" && !s.invoice.paidOn).map((s) => s.invoice.haulierCustomerId))]);

  // The hauliers' addresses and IDs from the Customer Database (one read each), our IČO, and the ČNB rates of the DUZP days.
  const parties = new Map<string, ReceivedParty>();
  for (const id of [...new Set(stored.map((s) => s.invoice.haulierCustomerId))]) {
    const h = (await haulierOf(companyId, id, undefined, { strict: true })).party;
    parties.set(id, { name: h.name, street: h.street, city: h.city, zip: h.postcode, ico: h.ico, dic: h.dic, country: h.country || "CZ" });
  }
  const rates = new Map<string, number | null>();
  for (const day of [...new Set(stored.filter((s) => s.invoice.currency !== "CZK").map((s) => s.invoice.duzp ?? s.invoice.issueDate))]) {
    rates.set(day, (await eurRate(day))?.rate ?? null);
  }
  const ours = await ourCompany();

  const skipped: PohodaExportSkipped[] = [];
  // Those the file could not take (kept on the export's record: Review 3 R3A-3), apart from those only exported before.
  const leftOut: PohodaExportSkipped[] = [];
  const docs: ReceivedDoc[] = [];
  for (const { invoice: inv, lines } of stored) {
    const kind = inv.kind === "CREDIT_NOTE" ? "CREDIT_NOTE" : "INVOICE";
    const skip = (reason: string) => skipped.push({ invoiceNumber: inv.invoiceNumber, haulierName: inv.haulierName, kind, reason });
    // Entered in Pohoda by hand (Review 3 R3A-3): in no file, "again" neither - it would be there twice.
    if (inv.pohodaExportedAt && inv.pohodaByHandBy) {
      skip(`Entered in Pohoda by hand on ${czDay(businessDay(inv.pohodaExportedAt))}`);
      continue;
    }
    if (inv.pohodaExportedAt && !includeExported) {
      skip(`Exported to Pohoda on ${czDay(businessDay(inv.pohodaExportedAt))}`);
      continue;
    }
    const party = parties.get(inv.haulierCustomerId)!;
    const screening = kind === "INVOICE" && !inv.paidOn ? screenings.get(inv.haulierCustomerId) : undefined;
    const doc: ReceivedDoc = {
      ...(screening && isScreeningHit(screening) ? { doNotPay: DO_NOT_PAY_SCREENING } : {}),
      id: inv.id,
      kind,
      invoiceNumber: inv.invoiceNumber,
      creditsInvoiceNumber: inv.creditsInvoiceNumber ?? "",
      issueDate: inv.issueDate,
      duzp: inv.duzp,
      receivedOn: inv.receivedOn,
      dueDate: inv.dueDate,
      currency: inv.currency,
      rate: inv.currency === "CZK" ? null : (rates.get(inv.duzp ?? inv.issueDate) ?? null),
      net: inv.totalNet,
      vat: inv.vatAmount,
      gross: inv.totalGross,
      // The DIČ the invoice was approved with, when the Customer Database has none.
      partner: { ...party, dic: party.dic || inv.haulierVatId || "" },
      lines: lines.map((l) => ({ text: l.targetRef || "Přeprava", net: l.invoiced })),
    };
    const problem = receivedProblem(doc);
    if (problem) {
      skip(`Not in the file: ${problem}. Enter it in Pohoda by hand, then mark it “Entered in Pohoda by hand” on the invoice`);
      leftOut.push(skipped.at(-1)!);
      continue;
    }
    docs.push(doc);
  }
  if (!docs.length) {
    throw APIError.failedPrecondition(`Nothing to export from ${period}: ${skipped.length} left out (exported before, or their figures do not add up)`).withDetails({ skipped });
  }

  const exportId = randomUUID();
  // The pack's note says when it also carries earlier documents (Review 3, minor 5).
  const earlierInFile = docs.filter((d) => lateIds.has(d.id)).length;
  const packNote = `Přijaté faktury dopravců s DUZP ${period}${earlierInFile ? ` a ${earlierInFile} dříve neexportovaných` : ""} (Shipment Tracker)`;
  const xml = buildReceivedXml({ id: `STH-${exportId}`, ico: ours.ico, note: packNote, documents: docs });
  const bytes = encodeWindows1250(xml);
  const fileSha256 = createHash("sha256").update(bytes).digest("hex");
  const fileName = receivedFileName(from, to);
  const by = await userName(actor.userID);
  // The documents this file carries for the first time: each must still be "not exported" when the export is recorded
  // (Test Council S11-14). Two exports in the same moment - two managers, or a double click - both read them as not
  // exported and both files carried them; imported both, Pohoda had every invoice twice.
  const firstTime = docs.filter((d) => !stored.find((s) => s.invoice.id === d.id)?.invoice.pohodaExportedAt).map((d) => d.id);
  await inTx(async (tx) => {
    const marked = await haulierInvoiceRepository.recordPohodaExport(
      tx,
      {
        id: exportId,
        companyId,
        fromDate: from,
        toDate: to,
        documents: docs.length,
        invoiceIds: docs.map((d) => d.id),
        fileName,
        fileSha256,
        fileBase64: bytes.toString("base64"),
        skipped: leftOut,
        createdByUserId: actor.userID || null,
        createdBy: by,
      },
      docs.map((d) => d.id),
      new Date(),
      firstTime,
    );
    if (marked < firstTime.length) throw APIError.aborted(POHODA_EXPORT_RACE);
  });

  const warnings: string[] = [];
  if (!ours.ico) warnings.push("Our company has no IČO in Invoicing's company details: Pohoda asks which company the file is for");
  const again = docs.filter((d) => stored.find((s) => s.invoice.id === d.id)?.invoice.pohodaExportedAt).map((d) => d.invoiceNumber);
  if (again.length) warnings.push(`Exported before and in this file again: ${again.slice(0, 10).join(", ")}${again.length > 10 ? ` and ${again.length - 10} more` : ""}. If an earlier file was imported in Pohoda, remove them there first`);
  const earlier = docs.filter((d) => lateIds.has(d.id));
  if (earlier.length) {
    warnings.push(
      `Approved after their month was exported, and in this file now (DUZP before ${czDay(from)}): ${listed(earlier.map((d) => d.invoiceNumber))}. Pohoda books each on its DUZP: ask the accountant first if that month is already closed`,
    );
  }
  const stopped = docs.filter((d) => d.doNotPay);
  if (stopped.length) {
    warnings.push(
      `Do not pay: the haulier's sanctions screening found a match or a possible match - ${listed(stopped.map((d) => `${d.invoiceNumber} (${d.partner.name})`))}. In the file each is marked “${DO_NOT_PAY_SCREENING}”; a manager clears the screening in the Customer Database first`,
    );
  }
  const unread = [...new Set(stored.filter((s) => docs.some((d) => d.id === s.invoice.id) && s.invoice.kind !== "CREDIT_NOTE" && !s.invoice.paidOn && screenings.get(s.invoice.haulierCustomerId) === "unread").map((s) => s.invoice.haulierName))];
  if (unread.length) warnings.push(`The sanctions screening could not be read just now for ${listed(unread)}: look in the Customer Database before paying`);
  const creditNotes = docs.filter((d) => d.kind === "CREDIT_NOTE").length;
  return {
    exportId,
    fileName,
    contentBase64: bytes.toString("base64"),
    contentType: CONTENT_TYPE,
    from,
    to,
    documents: docs.length,
    invoices: docs.length - creditNotes,
    creditNotes,
    earlier: earlier.length,
    skipped,
    warnings,
  };
}

/** The company's exports, newest first (a manager). */
export async function pohodaExports(actor: Actor): Promise<HaulierPohodaExportItem[]> {
  requireManager(actor.role, "see the exports to Pohoda");
  return (await haulierInvoiceRepository.pohodaExports(actor.companyID, 200)).map((e) => ({
    id: e.id,
    at: e.createdAt.toISOString(),
    by: e.createdBy,
    from: e.fromDate,
    to: e.toDate,
    documents: e.documents,
    fileName: e.fileName,
    skipped: e.skipped ?? [],
  }));
}

/**
 * The approved invoices and credit notes in no export yet, oldest DUZP first (a manager; Test Council S11-04): the
 * export dialog says which of them are from before the chosen period, so a late approval is seen and taken in.
 */
export async function notInPohoda(actor: Actor): Promise<{ documents: PohodaNotExported[]; truncated: boolean }> {
  requireManager(actor.role, "see the exports to Pohoda");
  const stored = await haulierInvoiceRepository.approvedNotExported(actor.companyID, null, MAX_NOT_EXPORTED + 1);
  return {
    documents: stored.slice(0, MAX_NOT_EXPORTED).map(({ invoice: inv }) => ({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      haulierName: inv.haulierName,
      kind: inv.kind === "CREDIT_NOTE" ? ("CREDIT_NOTE" as const) : ("INVOICE" as const),
      day: dayOf(inv),
    })),
    truncated: stored.length > MAX_NOT_EXPORTED,
  };
}

/** An export's file as it was made: the same bytes (a manager). */
export async function pohodaExportFile(actor: Actor, id: string): Promise<FileDownload> {
  requireManager(actor.role, "download an export to Pohoda");
  const row = isUuid(id) ? await haulierInvoiceRepository.pohodaExport(actor.companyID, id) : null;
  if (!row) throw APIError.notFound("This export is not there");
  return { fileName: row.fileName, fileBase64: row.fileBase64, contentType: CONTENT_TYPE };
}
