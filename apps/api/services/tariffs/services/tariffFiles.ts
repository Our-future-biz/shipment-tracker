import { createHash, randomUUID } from "node:crypto";
import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { businessDay, isRealYmd } from "../../../lib/businessDate";
import { iso, isoOrNull } from "../../../lib/db/serialize";
import type { Actor } from "../../../lib/rbac";
import { constraintOf } from "../../../lib/db/errors";
import { userRefs } from "../../../lib/userNames";
import { isUuid } from "../../../lib/uuid";
import type { SheetPreview, SupplierTariffMode, SupplierTariffVersion, TariffChange, TariffFile, TariffFinding } from "../interfaces/interfaces";
import { findingTotals } from "../lib/railConvert";
import { supplierCoveredUntil } from "../lib/tariffCoverage";
import { readSheets, type ReadOptions, type Sheet } from "../lib/sheet";
import { sameFileRefusal, tariffRepository, type ChangedBy, type DraftRows, type DraftTariff, type TariffFields, type VersionDates } from "../repositories/tariff.repository";
import type { TariffLayout, TariffRecord, TariffVersionRecord } from "../schemas/tariff.schema";
import { tariffFileBucket } from "../storage/tariffFileBucket";

// What every kind of supplier tariff (rail, collections, ocean) does the same way: its suppliers in
// the Customer Database, the uploaded file and where it is kept, a draft saved, read again, approved
// or thrown away, a version found by its id and its tariff's kind, and a version as listed.

const MAX_FILE_BYTES = 10 * 1024 * 1024;

const CONTENT_TYPES: Record<string, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xlsm: "application/vnd.ms-excel.sheet.macroEnabled.12",
  csv: "text/csv",
  txt: "text/plain",
};
const contentTypeOf = (fileName: string) => CONTENT_TYPES[fileName.toLowerCase().split(".").pop() ?? ""] ?? "application/octet-stream";

export const businessToday = () => businessDay(new Date());

// Who supplies each kind of tariff: the Customer Database role, and how a refusal names it.
const SUPPLIERS = {
  rail: { role: "rail_operator", notOne: "This company is not a rail operator in the Customer Database", notTheirs: "This tariff is not one of the rail operator's" },
  collection: {
    role: "first_last_mile_haulier",
    notOne: "This company is not a first / last mile haulier in the Customer Database",
    notTheirs: "This tariff is not one of the haulier's",
  },
  ocean: { role: "shipping_line", notOne: "This company is not a shipping line in the Customer Database", notTheirs: "This tariff is not one of the shipping line's" },
} as const;

/** A version or tariff id from a URL; one that cannot be an id is simply not found. */
function requireId(id: string, what: string): string {
  if (!isUuid(id)) throw APIError.notFound(`${what} not found`);
  return id;
}

/**
 * The caller's company's suppliers of a kind of tariff (Customer Database companies with its role),
 * or those of `ids` that have it, with the declined ones among them when `declinedToo`. The customers service takes the company from the caller's sign-in.
 */
export async function suppliersOf(mode: SupplierTariffMode, ids?: string[], declinedToo = false) {
  if (ids && !ids.length) return [];
  const { companies } = await customers._internalCompaniesWithRole({ role: SUPPLIERS[mode].role, ids, ...(declinedToo ? { declinedToo } : {}) });
  return companies;
}

/** A supplier company as the Customer Database gives it. */
export type SupplierCompany = Awaited<ReturnType<typeof suppliersOf>>[number];

/** Suppliers by whether their prices are offered on quotes. */
export interface OfferingSuppliers {
  offering: SupplierCompany[];
  /** Marked "Not in use" in the Customer Database, or waiting for approval or declined there: not offered */
  held: SupplierCompany[];
}

/** The suppliers of a kind of tariff among `ids`: those whose prices are offered on quotes, and those held back. */
export async function offeringSuppliers(mode: SupplierTariffMode, ids: string[]): Promise<OfferingSuppliers> {
  const companies = await suppliersOf(mode, ids, true);
  const offers = (c: SupplierCompany) => c.inUse && c.approvalStatus === "";
  return { offering: companies.filter(offers), held: companies.filter((c) => !offers(c)) };
}

/** A supplier with its tariffs of one kind and their versions, newest first. */
export interface SupplierTariffs {
  company: SupplierCompany;
  tariffs: TariffRecord[];
  versions: TariffVersionRecord[];
}

/**
 * The suppliers of a kind of tariff (or those of `ids`), by company name, each with its tariffs and their
 * versions. The whole list also has the suppliers waiting for approval (or declined) that have tariffs, which
 * the Customer Database answers by id only. A tariff left without any version is none: it prices nothing.
 */
export async function supplierTariffs(companyId: string, mode: SupplierTariffMode, ids?: string[]): Promise<SupplierTariffs[]> {
  let companies = await suppliersOf(mode, ids);
  if (ids && !companies.length) return [];
  const tariffs = await tariffRepository.list(companyId, mode, ids && companies.map((c) => c.id));
  if (!ids) {
    const listed = new Set(companies.map((c) => c.id));
    const others = await suppliersOf(mode, [...new Set(tariffs.map((t) => t.supplierCustomerId))].filter((id) => !listed.has(id)));
    if (others.length) companies = [...companies, ...others].sort((a, b) => a.companyName.localeCompare(b.companyName, "cs"));
  }
  const versions = await tariffRepository.versionsOf(companyId, tariffs.map((t) => t.id));
  const withVersion = new Set(versions.map((v) => v.tariffId));
  return companies.map((company) => {
    const own = tariffs.filter((t) => t.supplierCustomerId === company.id && withVersion.has(t.id));
    const ownIds = new Set(own.map((t) => t.id));
    return { company, tariffs: own, versions: versions.filter((v) => ownIds.has(v.tariffId)) };
  });
}

/** What every supplier list shows of a supplier: the company, and its tariffs at a glance. */
export interface SupplierGlance {
  customerId: string;
  companyName: string;
  ico: string;
  city: string;
  country: string;
  tariffCount: number;
  /** Versions that price on the day */
  activeCount: number;
  draftCount: number;
  /** The soonest end of a version pricing on the day, YYYY-MM-DD; null when none ends */
  activeUntil: string | null;
  /**
   * The last day everything the supplier prices on the day goes on without a gap, versions that start later
   * counted: the soonest end among its ports and directions (lib/tariffCoverage), YYYY-MM-DD; null when none
   * of them ends, or none prices on the day (Council Review 5, K12).
   */
  coveredUntil: string | null;
  /** The supplier rating, 0–5 stars, null when not rated */
  rating: number | null;
  /** False when marked "Not in use" in the Customer Database: its prices are not offered on quotes */
  inUse: boolean;
  /** "" = approved; "pending" or "declined" in Company approval: its prices are not offered either */
  approvalStatus: string;
}

/**
 * The order of "best first" (Council Outlay 7, D14): 5 down to 1 star, then not rated, then 0. Offers stay
 * cheapest first; this only settles an exact tie on price (D13).
 */
export const ratingRank = (rating: number | null): number => (rating === null ? 0.5 : rating === 0 ? -1 : rating);

export function supplierGlance({ company, tariffs, versions }: SupplierTariffs, day: string): SupplierGlance {
  const pricing = versions.filter((v) => pricesOn(v, day));
  const ends = pricing.map((v) => v.validTo).filter((d): d is string => d !== null);
  return {
    customerId: company.id,
    companyName: company.companyName,
    ico: company.ico,
    city: company.city,
    country: company.country,
    tariffCount: tariffs.length,
    activeCount: pricing.length,
    draftCount: versions.filter((v) => v.status === "draft").length,
    activeUntil: ends.length ? ends.sort()[0]! : null,
    coveredUntil: supplierCoveredUntil(tariffs, versions, day),
    rating: company.rating,
    inUse: company.inUse,
    approvalStatus: company.approvalStatus,
  };
}

const MAX_FILE_NAME = 200;

// A file's name as kept: at most 200 characters, cut before its ending (.xlsx), which says how the file is read,
// and without control characters, which the database does not take.
function keptFileName(name: string): string {
  const clean = name.replace(/\p{Cc}/gu, "").trim();
  if (clean.length <= MAX_FILE_NAME) return clean;
  const ending = /\.[^.]{1,10}$/.exec(clean)?.[0] ?? "";
  return clean.slice(0, MAX_FILE_NAME - ending.length) + ending;
}

/** The file of an upload as bytes, refused when it has no name, is empty or is over 10 MB. */
export function uploadedFile(req: { fileName: string; fileBase64: string }): UploadedFile {
  const fileName = keptFileName(req.fileName);
  if (!fileName) throw APIError.invalidArgument("The file name is missing");
  const bytes = Buffer.from(req.fileBase64, "base64");
  if (!bytes.length) throw APIError.invalidArgument("The file is empty");
  if (bytes.length > MAX_FILE_BYTES) throw APIError.invalidArgument("The file is larger than 10 MB");
  return { fileName, bytes };
}

export interface UploadedFile {
  fileName: string;
  bytes: Buffer;
}

/** What an upload is for: a supplier of the kind, and the tariff when it is a new version of one; refused otherwise. */
export interface UploadTarget {
  supplier: SupplierCompany;
  /** null for a new tariff */
  tariff: TariffRecord | null;
  mode: SupplierTariffMode;
}

export async function uploadTarget(companyId: string, mode: SupplierTariffMode, supplierCustomerId: string, tariffId: string | undefined): Promise<UploadTarget> {
  const [supplier] = await suppliersOf(mode, [supplierCustomerId]);
  if (!supplier) throw APIError.notFound(SUPPLIERS[mode].notOne);
  if (!tariffId) return { supplier, tariff: null, mode };
  const tariff = isUuid(tariffId) ? await tariffRepository.get(companyId, tariffId) : null;
  if (!tariff || tariff.mode !== mode || tariff.supplierCustomerId !== supplier.id) throw APIError.notFound(SUPPLIERS[mode].notTheirs);
  return { supplier, tariff, mode };
}

const sha256Of = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/**
 * Refuses a file the supplier's tariffs of the kind already have, naming the tariff and version; nothing when the user
 * wants it anyway (`allowSameFile`). Asked before the AI is, so a second try costs no reading; saveDraft asks again.
 */
export async function refuseSameFile(companyId: string, target: UploadTarget, file: UploadedFile, allowSameFile = false): Promise<void> {
  if (allowSameFile) return;
  const same = await tariffRepository.sameFile(companyId, target.supplier.id, target.mode, sha256Of(file.bytes));
  if (same) throw sameFileRefusal(same);
}

/** The sheets of a file; a file that is no readable spreadsheet is refused as such. */
export async function sheetsOf(bytes: Buffer, fileName: string, options: ReadOptions = {}): Promise<Sheet[]> {
  let sheets: Sheet[];
  try {
    sheets = await readSheets(bytes, fileName, options);
  } catch (err) {
    if (err instanceof APIError) throw err;
    log.warn(err, "tariff: file not readable", { fileName });
    throw APIError.invalidArgument("The file could not be read as a spreadsheet. Save it as .xlsx in Excel and upload it again.");
  }
  if (!sheets.length) throw APIError.invalidArgument("The file has no rows");
  return sheets;
}

/** What reading a file with a layout gives a draft besides its rows: the layout and its dates, what the checks found, the sheets' first rows. */
export interface ReadFields {
  validFrom: string | null;
  validTo: string | null;
  currency: string;
  layout: TariffLayout;
  findings: TariffFinding[];
  preview: SheetPreview[];
  rowCount: number;
  warningCount: number;
  errorCount: number;
}

/** The finding of a layout the file cannot be read with at all (a sheet it does not have). */
export const unusableLayout = (problem: string): TariffFinding => ({ level: "error", code: "layout_unusable", message: problem, count: 1, rows: [] });

export function readFields(read: { layout: TariffLayout; currency: string; findings: TariffFinding[]; rowCount: number }, preview: SheetPreview[]): ReadFields {
  const totals = findingTotals(read.findings);
  return {
    validFrom: read.layout.validFrom,
    validTo: read.layout.validTo,
    currency: read.currency,
    layout: read.layout,
    findings: read.findings,
    preview,
    rowCount: read.rowCount,
    warningCount: totals.warnings,
    errorCount: totals.errors,
  };
}

/** Keeps an uploaded file in the bucket under the company's own prefix; its key goes on the version. */
async function storeSource(companyId: string, fileName: string, bytes: Buffer): Promise<string> {
  const key = `${companyId}/${randomUUID()}/${fileName.replace(/[^\w.-]+/g, "_")}`;
  await tariffFileBucket.upload(key, bytes, { contentType: contentTypeOf(fileName) });
  return key;
}

/** Removes the file of an upload whose draft could not be saved. */
async function dropSource(key: string): Promise<void> {
  await tariffFileBucket.remove(key).catch((e) => log.warn("could not remove the file of a tariff upload that failed", { key, error: String(e) }));
}

/**
 * A write of a draft whose refusal by the database is told and logged without the statement: drizzle's error
 * carries all of it, the supplier's prices included.
 */
async function savingRows<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    if (err instanceof APIError) throw err;
    const { code, table, column } = ((err as { cause?: unknown }).cause ?? err) as { code?: unknown; table?: unknown; column?: unknown };
    log.error("tariff: a draft could not be saved", { code: String(code ?? ""), table: String(table ?? ""), column: String(column ?? ""), constraint: constraintOf(err) ?? "" });
    // Encore hides the text of an internal error from the user, who is to read this one.
    throw APIError.unavailable("The tariff could not be saved. Try again; if it fails again, tell your administrator.");
  }
}

/** Who makes a change, for the record of changes. */
const changedBy = async (actor: Actor): Promise<ChangedBy> => ({ userId: actor.userID, name: (await userName(actor.userID)) ?? "" });

/**
 * Saves an upload as a new draft with its rows: the file is kept first, and removed again when the
 * draft cannot be saved. Refused for a file the supplier's tariffs already have, unless `allowSameFile`.
 * The id of the new version.
 */
export async function saveDraft(
  actor: Actor,
  file: UploadedFile,
  tariff: DraftTariff,
  fields: ReadFields & { layoutSource: "ai" | "remembered" },
  rows: DraftRows,
  options: { allowSameFile?: boolean } = {},
): Promise<string> {
  const key = await storeSource(actor.companyID, file.fileName, file.bytes);
  try {
    const createdBy = await userName(actor.userID);
    const version = await savingRows(() =>
      tariffRepository.createDraft(
        actor.companyID,
        tariff,
        {
          ...fields,
          sourceFileName: file.fileName,
          sourceSha256: sha256Of(file.bytes),
          sourceKey: key,
          createdByUserId: actor.userID,
          createdBy,
        },
        rows,
        options,
      ),
    );
    return version.id;
  } catch (err) {
    await dropSource(key);
    throw err;
  }
}

/** The sheets of a draft's kept file, to read again with a corrected layout; refused for a version that is no draft or has no file. */
export async function draftSheets(v: TariffVersionRecord, options: ReadOptions = {}): Promise<Sheet[]> {
  if (v.status !== "draft") throw APIError.failedPrecondition("Only a draft's layout can be changed");
  if (!v.sourceKey) throw APIError.failedPrecondition("This version has no file to read again");
  return sheetsOf(await tariffFileBucket.download(v.sourceKey), v.sourceFileName ?? "tariff.xlsx", options);
}

/** Replaces a draft's rows and findings with those of a corrected layout; refused when it changed after `seenAt`. */
export async function replaceDraft(actor: Actor, versionId: string, fields: ReadFields, rows: DraftRows, seenAt?: string): Promise<void> {
  const by = await changedBy(actor);
  const updated = await savingRows(() => tariffRepository.replaceDraft(actor.companyID, versionId, { ...fields, layoutSource: "edited" }, rows, by, seenAt));
  if (!updated) throw APIError.failedPrecondition("This version is not a draft any more");
}

// A tariff of a company that lost the supplier's role prices nothing: changing or approving it is refused, not
// done without effect.
async function requireSupplier(mode: SupplierTariffMode, supplierCustomerId: string): Promise<void> {
  if (!(await suppliersOf(mode, [supplierCustomerId])).length) throw APIError.failedPrecondition(`${SUPPLIERS[mode].notOne}, so its tariffs are not used`);
}

/**
 * Approves a draft without errors, or a replaced version again: it prices from its start date, the versions it
 * overlaps give way. The repository's reason when it cannot; refused when it changed after `seenAt`.
 */
export async function approveVersion(actor: Actor, versionId: string, seenAt?: string): Promise<void> {
  const v = await tariffRepository.getVersion(actor.companyID, requireId(versionId, "Tariff version"));
  const t = v && (await tariffRepository.get(actor.companyID, v.tariffId));
  if (!t) throw APIError.notFound("Tariff version not found");
  await requireSupplier(t.mode, t.supplierCustomerId);
  const result = await tariffRepository.approve(actor.companyID, versionId, await changedBy(actor), seenAt);
  if (result.ok) return;
  if (result.reason === "not_found") throw APIError.notFound("Tariff version not found");
  throw APIError.failedPrecondition(result.reason);
}

/**
 * Changes the dates of an active version of the kind (a manager, once it is approved): it prices
 * from the new start to the new end, or with no end. Refused when the end is before the start, or
 * when the dates overlap another active version of the tariff, or when it changed after `seenAt`.
 */
export async function changeVersionDates(actor: Actor, versionId: string, mode: SupplierTariffMode, req: VersionDates, seenAt?: string): Promise<void> {
  const validFrom = req.validFrom.trim();
  const validTo = req.validTo?.trim() || null;
  if (!isRealYmd(validFrom)) throw APIError.invalidArgument("The start date is not a date (YYYY-MM-DD)");
  if (validTo !== null && !isRealYmd(validTo)) throw APIError.invalidArgument("The end date is not a date (YYYY-MM-DD)");
  if (validTo !== null && validTo < validFrom) throw APIError.invalidArgument("The end date is before the start date");
  const { t } = await versionOfMode(actor.companyID, versionId, mode);
  await requireSupplier(mode, t.supplierCustomerId);
  const result = await tariffRepository.setDates(actor.companyID, versionId, { validFrom, validTo }, await changedBy(actor), seenAt);
  if (result.ok) return;
  if (result.reason === "not_found") throw APIError.notFound("Tariff version not found");
  throw APIError.failedPrecondition(result.reason);
}

/** Throws a draft of the kind away; the file stays in storage with the soft-deleted version. */
export async function discardVersion(companyId: string, versionId: string, mode: SupplierTariffMode, seenAt?: string): Promise<void> {
  await versionOfMode(companyId, versionId, mode);
  if (!(await tariffRepository.discard(companyId, versionId, seenAt))) throw APIError.failedPrecondition("Only a draft can be discarded");
}

/** The file a version of the kind was read from, as uploaded. */
export async function sourceFile(companyId: string, versionId: string, mode: SupplierTariffMode): Promise<TariffFile> {
  const { v } = await versionOfMode(companyId, versionId, mode);
  if (!v.sourceKey) throw APIError.notFound("This version has no file");
  const fileName = v.sourceFileName ?? `tariff-v${v.versionNo}.xlsx`;
  const bytes = await tariffFileBucket.download(v.sourceKey);
  return { fileName, fileBase64: bytes.toString("base64"), contentType: contentTypeOf(fileName) };
}

/** A tariff's name as saved: trimmed, at most 200 characters; refused when empty. */
export function tariffName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw APIError.invalidArgument("The tariff needs a name");
  return trimmed.slice(0, 200);
}

/**
 * Changes a tariff of the kind and records what changed; its versions and prices stay as they are. Refused when it
 * changed after `seenAt`.
 */
export async function updateTariff(actor: Actor, tariffId: string, mode: SupplierTariffMode, fields: Partial<TariffFields>, seenAt?: string): Promise<TariffRecord> {
  const t = await tariffOfMode(actor.companyID, tariffId, mode);
  await requireSupplier(mode, t.supplierCustomerId);
  const row = await tariffRepository.update(actor.companyID, tariffId, fields, await changedBy(actor), seenAt);
  if (!row) throw APIError.notFound("Tariff not found");
  return row;
}

/** The recorded changes of each of the tariffs and its versions' dates, newest first; an empty list for one without any. */
export async function changesOf(companyId: string, tariffIds: string[]): Promise<Map<string, TariffChange[]>> {
  const changes = new Map<string, TariffChange[]>(tariffIds.map((id) => [id, []]));
  for (const c of await tariffRepository.changesOf(companyId, tariffIds)) {
    changes.get(c.tariffId)?.push({ at: iso(c.createdAt), by: c.changedBy, what: c.what, versionId: c.versionId });
  }
  return changes;
}

/** A user's display name, for who uploaded or approved; null when unknown. */
export async function userName(userId: string): Promise<string | null> {
  return (await userRefs([userId])).get(userId)?.name ?? null;
}

/**
 * A live version and its tariff, when the tariff is of the kind asked for: a rail version is not
 * found among collections and the other way round.
 */
export async function versionOfMode(companyId: string, versionId: string, mode: SupplierTariffMode): Promise<{ v: TariffVersionRecord; t: TariffRecord }> {
  const v = await tariffRepository.getVersion(companyId, requireId(versionId, "Tariff version"));
  const t = v ? await tariffRepository.get(companyId, v.tariffId) : null;
  if (!v || !t || t.mode !== mode) throw APIError.notFound("Tariff version not found");
  return { v, t };
}

/** A tariff of the kind asked for; not found otherwise. */
async function tariffOfMode(companyId: string, tariffId: string, mode: SupplierTariffMode): Promise<TariffRecord> {
  const t = await tariffRepository.get(companyId, requireId(tariffId, "Tariff"));
  if (!t || t.mode !== mode) throw APIError.notFound("Tariff not found");
  return t;
}

export const summaryOf = (v: TariffVersionRecord): SupplierTariffVersion => ({
  id: v.id,
  tariffId: v.tariffId,
  versionNo: v.versionNo,
  status: v.status,
  validFrom: v.validFrom,
  validTo: v.validTo,
  currency: v.currency,
  rowCount: v.rowCount,
  warningCount: v.warningCount,
  errorCount: v.errorCount,
  layoutSource: v.layoutSource,
  sourceFileName: v.sourceFileName,
  createdAt: iso(v.createdAt),
  createdBy: v.createdBy,
  activatedAt: isoOrNull(v.activatedAt),
  activatedBy: v.activatedBy,
  datesChangedAt: isoOrNull(v.datesChangedAt),
  datesChangedBy: v.datesChangedBy,
  updatedAt: iso(v.updatedAt),
});

/** Whether a version prices on `day`: approved and within its dates. */
const pricesOn = (v: TariffVersionRecord, day: string) => v.status === "active" && (v.validFrom ?? "") <= day && (v.validTo === null || v.validTo >= day);
