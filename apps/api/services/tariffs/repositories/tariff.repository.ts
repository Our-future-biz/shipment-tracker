import { APIError } from "encore.dev/api";
import { and, asc, count, desc, eq, getTableColumns, gte, inArray, isNull, lte, max, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { containsAllWords, foldDiacritics, foldSql } from "../../../lib/db/textSearch";
import { samePortCodes } from "../../../lib/geo/carrierPorts";
import { db } from "../db/db";
import { datesChange, showDay, showMoment, tariffFieldChanges } from "../lib/tariffChanges";
import { giveWay } from "../lib/versionGiveWay";
import type {
  CollectionData,
  CollectionFreightMode,
  CollectionHub,
  OceanData,
  OceanPort,
  RailBand,
  RailDirection,
  RailRateRow,
  SupplierTariffMode,
  TariffFinding,
  TariffPortCode,
} from "../interfaces/interfaces";
import {
  collectionAreaTable,
  collectionDistanceTable,
  collectionHubTable,
  collectionRateTable,
  collectionRegionTable,
  oceanPortTable,
  oceanRateTable,
  railRateTable,
  tariffChangeTable,
  tariffTable,
  tariffVersionTable,
  type CollectionRateRecord,
  type CollectionRegionRecord,
  type NewTariffVersionRecord,
  type OceanPortRecord,
  type OceanRateRecord,
  type RailRateRecord,
  type TariffChangeRecord,
  type TariffRecord,
  type TariffVersionRecord,
} from "../schemas/tariff.schema";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** What a draft is saved with besides its rows; the tariff, number and company are set here. */
export interface DraftFields extends Omit<NewTariffVersionRecord, "id" | "companyId" | "tariffId" | "versionNo" | "status"> {}

/** What the user sets on a tariff: its name; a rail tariff's ports and import / export; a collections tariff's freight. */
export interface TariffFields {
  name: string;
  ports: TariffPortCode[];
  directions: RailDirection[];
  freightModes?: CollectionFreightMode[];
}

/** A new draft of an existing tariff. */
export interface ExistingDraftTariff {
  tariffId: string;
}

/** A new draft that starts a new tariff of the supplier. */
export interface NewDraftTariff extends TariffFields {
  supplierCustomerId: string;
  mode: SupplierTariffMode;
}

/** The tariff a new draft belongs to: an existing one, or a new one of the supplier. */
export type DraftTariff = ExistingDraftTariff | NewDraftTariff;

/** A draft's rows: a rail tariff's place rows, or everything a collections or an ocean tariff file holds. */
export type DraftRows = RailRateRow[] | CollectionData | OceanData;

/** An ocean rate with the UN/LOCODEs its port names mean. */
export interface OceanRateWithPorts extends OceanRateRecord {
  polCode: string | null;
  podCode: string | null;
}

/** What a page of an ocean version's rates is searched by. */
export interface OceanRateFilter {
  search?: string;
  table?: number;
  offset: number;
  limit: number;
}

/** A collections version that prices on a day, with its tariff, for offers. */
export interface CollectionCandidate {
  version: TariffVersionRecord;
  tariff: TariffRecord;
}

/** How many rows of each kind a collections version has. */
export interface CollectionCounts {
  rates: number;
  regions: number;
  distances: number;
  areas: number;
}

/** Who makes a change: kept with it in the record of changes. */
export interface ChangedBy {
  userId: string;
  /** Display name; empty when unknown */
  name: string;
}

/** The suppliers' version a file was uploaded as before. */
export interface SameFile {
  tariffName: string;
  versionNo: number;
  status: TariffVersionRecord["status"];
  createdAt: Date;
  createdBy: string | null;
}

/** The draft approved, as it now is. */
export interface ApproveSuccess {
  ok: true;
  version: TariffVersionRecord;
}

/** Why a draft is not approved: "not_found", or a sentence for the user. */
export interface ApproveRefusal {
  ok: false;
  reason: string;
}

export type ApproveResult = ApproveSuccess | ApproveRefusal;

/** An active version's dates, as a manager sets them: YYYY-MM-DD, no end when validTo is null. */
export interface VersionDates {
  validFrom: string;
  validTo: string | null;
}

/** The version with its new dates, or why they were refused: "not_found", or a sentence for the user. */
export type SetDatesResult = ApproveResult;

/** The port name as the pick left it. */
export interface OceanPortPicked {
  ok: true;
  port: OceanPortRecord;
}

/** Why a port was not picked. */
export interface OceanPortRefusal {
  ok: false;
  /** not_draft: the version was approved or thrown away meanwhile; no_such_name: it has no such port name */
  reason: "not_draft" | "no_such_name";
}

export type SetOceanPortResult = OceanPortPicked | OceanPortRefusal;

/** A draft's findings worked out again from those it has stored and the port names still to match. */
export type OceanFindingsAfterPick = (stored: TariffFinding[], pending: number) => { findings: TariffFinding[]; totals: { errors: number; warnings: number } };

/** A page of rows with how many match in all. */
export interface RowPage<T> {
  rows: T[];
  total: number;
}

/** What a collections postcode area gives: its zone and the country of its prices. */
export interface AreaZone {
  zone: string;
  country: string;
}

/** A port name a user picked or left out on a version, as the next upload takes it over. */
export interface OceanPick extends Pick<OceanPort, "side" | "name" | "countryHint" | "code" | "status"> {}

/** An inland place found by its postcode. */
export interface PostcodePlace {
  postcode: string;
}

/** An inland place found by its name. */
export interface NamedPlace {
  name: string;
}

/** A version a quote's buying line was priced from, on a day, with what its tariff is for now. */
export interface QuoteVersionRef {
  id: string;
  tariffId: string;
  valid: boolean;
  /** It starts to price after the day */
  startsLater: boolean;
  validFrom: string | null;
  validTo: string | null;
  ports: TariffPortCode[];
  directions: RailDirection[];
  freightModes: CollectionFreightMode[];
}

/** A rail rate a quote's buying line was priced from, whose last day has not passed. */
export interface QuoteRateRef {
  id: string;
  startsLater: boolean;
  validFrom: string | null;
  validTo: string | null;
}

/** Where a route's rows are looked for: the port, direction and day, and the inland place by postcode or name. */
export interface RouteQuery {
  port: TariffPortCode;
  direction: RailDirection;
  /** YYYY-MM-DD the prices must be valid on */
  date: string;
  /** ISO 3166-1 alpha-2 of the inland place */
  country: string;
  place: PostcodePlace | NamedPlace;
}

/** A row on a route with what pricing it needs from its version and tariff. */
export interface RouteRate extends RailRateRecord {
  versionNo: number;
  currency: string;
  versionValidTo: string | null;
  bands: RailBand[];
  tariffId: string;
  tariffName: string;
  supplierCustomerId: string;
}

export interface RateFilter {
  search?: string;
  via?: string;
  offset: number;
  limit: number;
}

// Postgres takes at most 65535 parameters a statement; the widest row (rail_rate) has 16 columns.
const RATE_BATCH = 1000;

const live = (companyId: string) => and(eq(tariffVersionTable.companyId, companyId), isNull(tariffVersionTable.deletedAt));

// Whether a version prices on a day from `from` to `to` (no end when null): both prices it then.
const overlaps = (version: Pick<TariffVersionRecord, "validFrom" | "validTo">, from: string, to: string | null) =>
  (version.validTo === null || version.validTo >= from) && (to === null || version.validFrom === null || version.validFrom <= to);

// Inserts in batches of RATE_BATCH rows, well inside Postgres' parameter limit.
async function insertBatched<T>(rows: T[], insert: (batch: T[]) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < rows.length; i += RATE_BATCH) await insert(rows.slice(i, i + RATE_BATCH));
}

async function insertRates(tx: Tx, companyId: string, versionId: string, rows: RailRateRow[]): Promise<void> {
  await insertBatched(rows, (b) => tx.insert(railRateTable).values(b.map((r) => ({ ...r, companyId, versionId }))));
}

async function insertCollection(tx: Tx, companyId: string, versionId: string, data: CollectionData): Promise<void> {
  const own = { companyId, versionId };
  await insertBatched(data.rates, (b) => tx.insert(collectionRateTable).values(b.map((r) => ({ ...r, ...own }))));
  await insertBatched(data.regions, (b) => tx.insert(collectionRegionTable).values(b.map((r) => ({ ...r, ...own }))));
  await insertBatched(data.distances, (b) => tx.insert(collectionDistanceTable).values(b.map((r) => ({ ...r, ...own }))));
  await insertBatched(data.areas, (b) => tx.insert(collectionAreaTable).values(b.map((r) => ({ ...r, ...own }))));
}

async function insertOcean(tx: Tx, companyId: string, versionId: string, data: OceanData): Promise<void> {
  const own = { companyId, versionId };
  await insertBatched(data.rates, (b) => tx.insert(oceanRateTable).values(b.map(({ table, ...r }) => ({ ...r, tableNo: table, ...own }))));
  await insertBatched(data.ports, (b) => tx.insert(oceanPortTable).values(b.map((p) => ({ ...p, ...own }))));
}

async function insertRows(tx: Tx, companyId: string, versionId: string, rows: DraftRows): Promise<void> {
  if (Array.isArray(rows)) await insertRates(tx, companyId, versionId, rows);
  else if ("regions" in rows) await insertCollection(tx, companyId, versionId, rows);
  else await insertOcean(tx, companyId, versionId, rows);
}

// Every table of a version's rows: each has the version and the company.
const ROW_TABLES = [railRateTable, collectionRateTable, collectionRegionTable, collectionDistanceTable, collectionAreaTable, oceanRateTable, oceanPortTable] as const;

// A version's rows of every kind, removed when its draft is read again or thrown away.
async function deleteRows(tx: Tx, companyId: string, versionId: string): Promise<void> {
  for (const table of ROW_TABLES) await tx.delete(table).where(and(eq(table.companyId, companyId), eq(table.versionId, versionId)));
}

/** A tariff or a version as the caller saw it, checked against what is stored. */
interface Seen {
  updatedAt: Date;
  tariffId: string;
  /** null for the tariff itself */
  versionId: string | null;
}

// Refuses a change made from a page older than what is stored: another user changed it meanwhile, and saving
// would silently undo that. Called with the row locked. Names who, when the change is on record.
async function refuseOutdated(
  tx: Tx,
  companyId: string,
  row: Seen,
  seenAt: string | undefined,
  approval?: Pick<TariffVersionRecord, "activatedAt" | "activatedBy">,
  next = "Reload the page and try again.",
): Promise<void> {
  if (seenAt === undefined) return;
  const seen = Date.parse(seenAt);
  if (Number.isNaN(seen)) throw APIError.invalidArgument("seenAt is not a time");
  if (row.updatedAt.getTime() <= seen) return;
  let name = approval?.activatedAt?.getTime() === row.updatedAt.getTime() ? approval.activatedBy : null;
  if (!name) {
    // A change on record was written with the same moment as the row.
    const [change] = await tx
      .select({ changedBy: tariffChangeTable.changedBy })
      .from(tariffChangeTable)
      .where(
        and(
          eq(tariffChangeTable.companyId, companyId),
          eq(tariffChangeTable.tariffId, row.tariffId),
          row.versionId ? eq(tariffChangeTable.versionId, row.versionId) : isNull(tariffChangeTable.versionId),
          eq(tariffChangeTable.createdAt, row.updatedAt),
        ),
      );
    name = change?.changedBy ?? null;
  }
  throw APIError.aborted(`${name || "Someone"} changed this meanwhile (${showMoment(row.updatedAt)}). ${next}`);
}

/** One line of the record of changes, before it is written with who and when. */
interface ChangeLine {
  what: string;
  versionId: string | null;
}

// Writes what was changed on a tariff into the record of changes, in the change's own transaction.
async function recordChanges(tx: Tx, companyId: string, tariffId: string, by: ChangedBy, at: Date, lines: ChangeLine[]): Promise<void> {
  if (!lines.length) return;
  await tx.insert(tariffChangeTable).values(lines.map((line) => ({ ...line, companyId, tariffId, createdAt: at, changedByUserId: by.userId, changedBy: by.name })));
}

// The company's live version with its tariff's row and then its own locked, in that order everywhere, so two
// users changing one tariff wait for each other and never in a circle. Null when there is none (any more).
async function lockVersion(tx: Tx, companyId: string, versionId: string): Promise<TariffVersionRecord | null> {
  const [found] = await tx.select().from(tariffVersionTable).where(and(eq(tariffVersionTable.id, versionId), live(companyId)));
  if (!found) return null;
  await tx
    .select({ id: tariffTable.id })
    .from(tariffTable)
    .where(and(eq(tariffTable.id, found.tariffId), eq(tariffTable.companyId, companyId)))
    .for("update");
  const [version] = await tx
    .select()
    .from(tariffVersionTable)
    .where(and(eq(tariffVersionTable.id, versionId), eq(tariffVersionTable.companyId, companyId)))
    .for("update");
  return version && !version.deletedAt ? version : null;
}

// The live version of the supplier's tariffs of a mode that was read from the same file, the newest; null when none was.
async function sameFileOf(on: typeof db | Tx, companyId: string, supplierCustomerId: string, mode: SupplierTariffMode, sha256: string): Promise<SameFile | null> {
  const [row] = await on
    .select({
      tariffName: tariffTable.name,
      versionNo: tariffVersionTable.versionNo,
      status: tariffVersionTable.status,
      createdAt: tariffVersionTable.createdAt,
      createdBy: tariffVersionTable.createdBy,
    })
    .from(tariffVersionTable)
    .innerJoin(tariffTable, eq(tariffTable.id, tariffVersionTable.tariffId))
    .where(
      and(
        live(companyId),
        eq(tariffVersionTable.sourceSha256, sha256),
        eq(tariffTable.companyId, companyId),
        isNull(tariffTable.deletedAt),
        eq(tariffTable.supplierCustomerId, supplierCustomerId),
        eq(tariffTable.mode, mode),
      ),
    )
    .orderBy(desc(tariffVersionTable.createdAt))
    .limit(1);
  return row ?? null;
}

/** The refusal of a file that is there already, naming the tariff and version it was read into. */
export const sameFileRefusal = (same: SameFile): APIError =>
  APIError.alreadyExists(
    `This file is already uploaded: version ${same.versionNo} of "${same.tariffName}"${same.status === "draft" ? " (a draft)" : ""}, ${showMoment(same.createdAt)}${same.createdBy ? ` by ${same.createdBy}` : ""}.`,
  );

// A postcode typed with its space ("100 00") is one word, not two to be found anywhere in the row.
const joinPostcodes = (search: string) => search.replace(/(?<!\d)(\d{3})\s+(\d{2})(?!\d)/g, "$1$2");

// A row prices every postcode of its range, though it writes only the first ("10000–19900" holds 11000).
const inPostcodeRange = (word: string) => (/^\d{5}$/.test(word) ? and(lte(railRateTable.postcodeFrom, word), gte(railRateTable.postcodeTo, word)) : undefined);

const polPort = alias(oceanPortTable, "pol_port");
const podPort = alias(oceanPortTable, "pod_port");

// The port name of a rate on one side, in the rate's own version and company.
const portOfRate = (port: typeof polPort | typeof podPort, side: "pol" | "pod", name: typeof oceanRateTable.polName | typeof oceanRateTable.podName) =>
  and(eq(port.companyId, oceanRateTable.companyId), eq(port.versionId, oceanRateTable.versionId), eq(port.side, side), eq(port.name, name));

// Ocean rates with the codes their port names mean (a name without a match gives null).
const oceanRatesWithPorts = () =>
  db
    .select({ ...getTableColumns(oceanRateTable), polCode: polPort.code, podCode: podPort.code })
    .from(oceanRateTable)
    .leftJoin(polPort, portOfRate(polPort, "pol", oceanRateTable.polName))
    .leftJoin(podPort, portOfRate(podPort, "pod", oceanRateTable.podName));

class TariffRepository {
  /** The company's live tariffs of a mode, of the given suppliers when named, by name as Czech sorts it (Dub before Cheb). */
  async list(companyId: string, mode: SupplierTariffMode, supplierIds?: string[]): Promise<TariffRecord[]> {
    const clauses = [eq(tariffTable.companyId, companyId), isNull(tariffTable.deletedAt), eq(tariffTable.mode, mode)];
    if (supplierIds) clauses.push(inArray(tariffTable.supplierCustomerId, supplierIds));
    const rows = await db.select().from(tariffTable).where(and(...clauses));
    return rows.sort((a, b) => a.name.localeCompare(b.name, "cs"));
  }

  async get(companyId: string, id: string): Promise<TariffRecord | null> {
    const [row] = await db
      .select()
      .from(tariffTable)
      .where(and(eq(tariffTable.id, id), eq(tariffTable.companyId, companyId), isNull(tariffTable.deletedAt)));
    return row ?? null;
  }

  /**
   * Changes a tariff and records what changed, who did it and when, in one transaction with its row locked.
   * Refused when it changed after `seenAt`; nothing is written when the fields are as stored. Null when there is none.
   */
  async update(companyId: string, id: string, fields: Partial<TariffFields>, by: ChangedBy, seenAt?: string): Promise<TariffRecord | null> {
    return db.transaction(async (tx) => {
      const mine = and(eq(tariffTable.id, id), eq(tariffTable.companyId, companyId), isNull(tariffTable.deletedAt));
      const [before] = await tx.select().from(tariffTable).where(mine).for("update");
      if (!before) return null;
      await refuseOutdated(tx, companyId, { updatedAt: before.updatedAt, tariffId: id, versionId: null }, seenAt);
      const changes = tariffFieldChanges(before, fields);
      if (!changes.length) return before;
      const now = new Date();
      const [row] = await tx.update(tariffTable).set({ ...fields, updatedAt: now }).where(mine).returning();
      await recordChanges(tx, companyId, id, by, now, changes.map((what) => ({ what, versionId: null })));
      return row!;
    });
  }

  /** The recorded changes of the tariffs and their versions' dates, newest first. */
  async changesOf(companyId: string, tariffIds: string[]): Promise<TariffChangeRecord[]> {
    if (!tariffIds.length) return [];
    return db
      .select()
      .from(tariffChangeTable)
      .where(and(eq(tariffChangeTable.companyId, companyId), inArray(tariffChangeTable.tariffId, tariffIds)))
      .orderBy(desc(tariffChangeTable.createdAt), asc(tariffChangeTable.what));
  }

  /** The version of the supplier's tariffs of a mode that was read from the same file; null when none was. */
  async sameFile(companyId: string, supplierCustomerId: string, mode: SupplierTariffMode, sha256: string): Promise<SameFile | null> {
    return sameFileOf(db, companyId, supplierCustomerId, mode, sha256);
  }

  /** The live versions of the tariffs, newest first. */
  async versionsOf(companyId: string, tariffIds: string[]): Promise<TariffVersionRecord[]> {
    if (!tariffIds.length) return [];
    return db
      .select()
      .from(tariffVersionTable)
      .where(and(live(companyId), inArray(tariffVersionTable.tariffId, tariffIds)))
      .orderBy(desc(tariffVersionTable.versionNo));
  }

  async getVersion(companyId: string, id: string): Promise<TariffVersionRecord | null> {
    const [row] = await db.select().from(tariffVersionTable).where(and(eq(tariffVersionTable.id, id), live(companyId)));
    return row ?? null;
  }

  /**
   * Saves a new draft with its rows, in one transaction: a new tariff first when there is none, or
   * the company's live tariff row locked so two uploads cannot take the same version number (the
   * unique index is the backstop) and a draft is never put under another company's tariff.
   *
   * A file the supplier's tariffs already have is refused, unless `allowSameFile`: a second try of an
   * upload whose answer was lost (a reload, a dropped connection) then does not save it twice, even
   * when both are read at once - the saves of one file wait for each other.
   */
  async createDraft(companyId: string, tariff: DraftTariff, fields: DraftFields, rows: DraftRows, options: { allowSameFile?: boolean } = {}): Promise<TariffVersionRecord> {
    return db.transaction(async (tx) => {
      const sha256 = options.allowSameFile ? null : fields.sourceSha256;
      if (sha256) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`tariff-file:${companyId}:${sha256}`}))`);
      const refuseSameFile = async (supplierCustomerId: string, mode: SupplierTariffMode) => {
        const same = sha256 ? await sameFileOf(tx, companyId, supplierCustomerId, mode, sha256) : null;
        if (same) throw sameFileRefusal(same);
      };
      let tariffId: string;
      if ("tariffId" in tariff) {
        tariffId = tariff.tariffId;
        const [locked] = await tx
          .select({ id: tariffTable.id, supplierCustomerId: tariffTable.supplierCustomerId, mode: tariffTable.mode })
          .from(tariffTable)
          .where(and(eq(tariffTable.id, tariffId), eq(tariffTable.companyId, companyId), isNull(tariffTable.deletedAt)))
          .for("update");
        if (!locked) throw APIError.notFound("Tariff not found");
        await refuseSameFile(locked.supplierCustomerId, locked.mode);
      } else {
        await refuseSameFile(tariff.supplierCustomerId, tariff.mode);
        const [created] = await tx.insert(tariffTable).values({ companyId, ...tariff }).returning({ id: tariffTable.id });
        tariffId = created!.id;
      }
      // Discarded drafts keep their numbers, so a number is never reused.
      const [{ last }] = await tx
        .select({ last: max(tariffVersionTable.versionNo) })
        .from(tariffVersionTable)
        .where(and(eq(tariffVersionTable.companyId, companyId), eq(tariffVersionTable.tariffId, tariffId)));
      const [version] = await tx
        .insert(tariffVersionTable)
        .values({ ...fields, companyId, tariffId, versionNo: (last ?? 0) + 1, status: "draft" })
        .returning();
      await insertRows(tx, companyId, version!.id, rows);
      return version!;
    });
  }

  /**
   * Replaces a draft's layout, findings and rows (its layout was corrected), and records who did it; null
   * when it is no draft. Refused when the draft changed after `seenAt`.
   */
  async replaceDraft(companyId: string, versionId: string, fields: Partial<DraftFields>, rows: DraftRows, by: ChangedBy, seenAt?: string): Promise<TariffVersionRecord | null> {
    return db.transaction(async (tx) => {
      const draft = await lockVersion(tx, companyId, versionId);
      if (!draft || draft.status !== "draft") return null;
      // The page reads the draft again by itself and keeps the layout's unsaved changes, which reloading would lose.
      await refuseOutdated(tx, companyId, { ...draft, versionId }, seenAt, undefined, "The page shows it now: check it, then read the file again.");
      const now = new Date();
      const [version] = await tx
        .update(tariffVersionTable)
        .set({ ...fields, updatedAt: now })
        .where(and(eq(tariffVersionTable.id, versionId), eq(tariffVersionTable.companyId, companyId)))
        .returning();
      await deleteRows(tx, companyId, versionId);
      await insertRows(tx, companyId, versionId, rows);
      await recordChanges(tx, companyId, draft.tariffId, by, now, [{ what: `Version ${draft.versionNo}: file read again with a corrected layout`, versionId }]);
      return version!;
    });
  }

  /**
   * Approves a draft without errors, in one transaction with the tariff's row locked. Active
   * versions its dates overlap give way (lib/versionGiveWay): one that started earlier now ends the
   * day before it starts, one that runs on after the draft ends now starts the day after it, and
   * one the draft covers wholly is superseded. A draft that would end inside an earlier version is
   * refused: it would split that version, leaving the dates after it without prices. So is an ocean
   * draft with a port name still to match, counted under the version's lock so a layout read again
   * meanwhile cannot slip pending ports through. The tariff remembers the draft's layout for the
   * next upload.
   *
   * A superseded version is approved again the same way, with the dates it had: what was approved
   * over it by mistake gives way to it. Every version whose dates or status another's approval
   * changes is recorded. Refused when the version changed after `seenAt`.
   */
  async approve(companyId: string, versionId: string, by: ChangedBy, seenAt?: string): Promise<ApproveResult> {
    return db.transaction(async (tx): Promise<ApproveResult> => {
      const version = await lockVersion(tx, companyId, versionId);
      if (!version) return { ok: false, reason: "not_found" };
      if (version.status === "active") return { ok: false, reason: "This version is already approved" };
      await refuseOutdated(tx, companyId, { ...version, versionId }, seenAt, version);
      if (version.errorCount > 0) return { ok: false, reason: "The draft still has errors; correct the layout or the file first" };
      const [{ pending }] = await tx
        .select({ pending: count() })
        .from(oceanPortTable)
        .where(and(eq(oceanPortTable.companyId, companyId), eq(oceanPortTable.versionId, versionId), eq(oceanPortTable.status, "pending")));
      if (pending > 0) return { ok: false, reason: `${pending} port names are not matched to a place yet: pick each one, or leave it out, first` };
      const from = version.validFrom;
      if (!from) return { ok: false, reason: "The draft has no start of validity" };

      const active = await tx
        .select()
        .from(tariffVersionTable)
        .where(and(live(companyId), eq(tariffVersionTable.tariffId, version.tariffId), eq(tariffVersionTable.status, "active"), ne(tariffVersionTable.id, versionId)));
      const overlapping = active.filter((other) => overlaps(other, from, version.validTo)).map((other) => ({ other, way: giveWay(other, from, version.validTo) }));
      // Asked of all of them before any is changed: a refusal returns, and what was written would stay.
      const split = overlapping.find(({ way }) => way.kind === "refuse");
      if (split) {
        // A replaced version's own dates can't be changed: the other one makes room for it.
        const advice = version.status === "superseded" ? `Change the dates of version ${split.other.versionNo} first, so that it starts after this one ends.` : "Give it the same end date or none.";
        return {
          ok: false,
          reason: `This version ends on ${showDay(version.validTo!)}, inside version ${split.other.versionNo}; approving it would leave the days after it without prices. ${advice}`,
        };
      }
      const now = new Date();
      const versionById = (id: string) => and(eq(tariffVersionTable.companyId, companyId), eq(tariffVersionTable.id, id));
      const because = `as version ${version.versionNo} was approved`;
      const lines: ChangeLine[] = [];
      for (const { other, way } of overlapping) {
        if (way.kind === "end" || way.kind === "start") {
          // One that starts later keeps pricing the days after the draft: superseding it would leave them without prices.
          const dates = { validFrom: way.kind === "start" ? way.validFrom : other.validFrom, validTo: way.kind === "end" ? way.validTo : other.validTo };
          await tx.update(tariffVersionTable).set({ ...dates, datesChangedAt: now, datesChangedBy: by.name, updatedAt: now }).where(versionById(other.id));
          lines.push({ what: datesChange(other.versionNo, other, dates, because)!, versionId: other.id });
        } else {
          await tx.update(tariffVersionTable).set({ status: "superseded", supersededAt: now, updatedAt: now }).where(versionById(other.id));
          lines.push({ what: `Version ${other.versionNo}: replaced, ${because}`, versionId: other.id });
        }
      }
      if (version.status === "superseded") lines.push({ what: `Version ${version.versionNo}: approved again`, versionId });
      const [approved] = await tx
        .update(tariffVersionTable)
        .set({ status: "active", supersededAt: null, activatedAt: now, activatedBy: by.name, updatedAt: now })
        .where(versionById(versionId))
        .returning();
      // Its updatedAt stays: it says when a user last changed the tariff's own fields, for refuseOutdated.
      await tx
        .update(tariffTable)
        .set({ layout: version.layout })
        .where(and(eq(tariffTable.companyId, companyId), eq(tariffTable.id, version.tariffId)));
      await recordChanges(tx, companyId, version.tariffId, by, now, lines);
      return { ok: true, version: approved! };
    });
  }

  /**
   * Changes an active version's dates, in one transaction with the tariff's row locked as approving
   * does, so a draft approved meanwhile cannot slip in between. Refused when the version is no
   * active one (any more) or changed after `seenAt`, or when its new dates overlap another active
   * version of the tariff: a day would then be priced by two versions. Who changed them and when is
   * kept on the version, and what they were in the record of changes.
   */
  async setDates(companyId: string, versionId: string, dates: VersionDates, by: ChangedBy, seenAt?: string): Promise<SetDatesResult> {
    return db.transaction(async (tx): Promise<SetDatesResult> => {
      const version = await lockVersion(tx, companyId, versionId);
      if (!version) return { ok: false, reason: "not_found" };
      await refuseOutdated(tx, companyId, { ...version, versionId }, seenAt, version);
      if (version.status !== "active") return { ok: false, reason: "Only an active version's dates can be changed" };
      const { validFrom, validTo } = dates;
      const what = datesChange(version.versionNo, version, dates);
      if (!what) return { ok: true, version };

      const active = await tx
        .select()
        .from(tariffVersionTable)
        .where(and(live(companyId), eq(tariffVersionTable.tariffId, version.tariffId), eq(tariffVersionTable.status, "active"), ne(tariffVersionTable.id, versionId)));
      const clash = active.filter((other) => overlaps(other, validFrom, validTo)).sort((a, b) => a.versionNo - b.versionNo)[0];
      if (clash) {
        const its = `${clash.validFrom ? showDay(clash.validFrom) : "…"} – ${clash.validTo ? showDay(clash.validTo) : "no end"}`;
        return { ok: false, reason: `These dates overlap version ${clash.versionNo} (${its}); change that version's dates first, or choose dates outside them.` };
      }
      const now = new Date();
      const [changed] = await tx
        .update(tariffVersionTable)
        .set({ validFrom, validTo, datesChangedAt: now, datesChangedBy: by.name, updatedAt: now })
        .where(and(eq(tariffVersionTable.companyId, companyId), eq(tariffVersionTable.id, versionId)))
        .returning();
      await recordChanges(tx, companyId, version.tariffId, by, now, [{ what, versionId }]);
      return { ok: true, version: changed! };
    });
  }

  /**
   * Throws a draft away: the version is soft-deleted, its rows (read from the kept file) removed. A tariff
   * left without any version goes with it: it would price nothing and could not be removed. False when it is no draft.
   * Refused when the draft changed after `seenAt`: what another user did on it meanwhile is not thrown away unseen.
   */
  async discard(companyId: string, versionId: string, seenAt?: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      const draft = await lockVersion(tx, companyId, versionId);
      if (!draft || draft.status !== "draft") return false;
      await refuseOutdated(tx, companyId, { ...draft, versionId }, seenAt);
      const now = new Date();
      await tx
        .update(tariffVersionTable)
        .set({ deletedAt: now, updatedAt: now })
        .where(and(eq(tariffVersionTable.id, versionId), eq(tariffVersionTable.companyId, companyId)));
      await deleteRows(tx, companyId, versionId);
      const [{ left }] = await tx
        .select({ left: count() })
        .from(tariffVersionTable)
        .where(and(live(companyId), eq(tariffVersionTable.tariffId, draft.tariffId)));
      if (!left) {
        await tx
          .update(tariffTable)
          .set({ deletedAt: now, updatedAt: now })
          .where(and(eq(tariffTable.id, draft.tariffId), eq(tariffTable.companyId, companyId)));
      }
      return true;
    });
  }

  /** A version's rows in sheet order, a page of them, with how many match. A sheet row can be several, one per postcode range: they follow by postcode. */
  async rates(companyId: string, versionId: string, filter: RateFilter): Promise<RowPage<RailRateRecord>> {
    const clauses = [eq(railRateTable.companyId, companyId), eq(railRateTable.versionId, versionId)];
    const columns = [railRateTable.place, railRateTable.postcode, railRateTable.region, railRateTable.note];
    const match = filter.search ? containsAllWords(columns, joinPostcodes(filter.search), inPostcodeRange) : undefined;
    if (match) clauses.push(match);
    if (filter.via) clauses.push(eq(railRateTable.via, filter.via));
    const where = and(...clauses);
    const [rows, [{ total }]] = await Promise.all([
      db.select().from(railRateTable).where(where).orderBy(asc(railRateTable.rowNo), asc(railRateTable.postcodeFrom), asc(railRateTable.id)).offset(filter.offset).limit(filter.limit),
      db.select({ total: count() }).from(railRateTable).where(where),
    ]);
    return { rows, total };
  }

  /**
   * The rows of the tariffs for the port and direction whose approved version prices on the day,
   * at the inland place: rows whose postcode range holds the postcode, or whose place is the name
   * (diacritics and case aside). In tariff and sheet order, all of them: a price is worked out for the
   * containers asked, so a limit here would drop rows that may be the cheapest.
   */
  async ratesOnRoute(companyId: string, q: RouteQuery): Promise<RouteRate[]> {
    const place =
      "postcode" in q.place
        ? and(lte(railRateTable.postcodeFrom, q.place.postcode), gte(railRateTable.postcodeTo, q.place.postcode))
        : sql`${foldSql(sql`${railRateTable.place}`)} = ${foldDiacritics(q.place.name.trim())}`;
    return db
      .select({
        ...getTableColumns(railRateTable),
        versionNo: tariffVersionTable.versionNo,
        currency: tariffVersionTable.currency,
        versionValidTo: tariffVersionTable.validTo,
        bands: sql<RailBand[]>`${tariffVersionTable.layout}->'bands'`,
        tariffId: tariffTable.id,
        tariffName: tariffTable.name,
        supplierCustomerId: tariffTable.supplierCustomerId,
      })
      .from(railRateTable)
      .innerJoin(tariffVersionTable, eq(tariffVersionTable.id, railRateTable.versionId))
      .innerJoin(tariffTable, eq(tariffTable.id, tariffVersionTable.tariffId))
      .where(
        and(
          eq(tariffTable.companyId, companyId),
          isNull(tariffTable.deletedAt),
          eq(tariffTable.mode, "rail"),
          sql`${q.port} = ANY(${tariffTable.ports})`,
          sql`${q.direction} = ANY(${tariffTable.directions})`,
          live(companyId),
          eq(tariffVersionTable.status, "active"),
          lte(tariffVersionTable.validFrom, q.date),
          or(isNull(tariffVersionTable.validTo), gte(tariffVersionTable.validTo, q.date)),
          eq(railRateTable.companyId, companyId),
          eq(railRateTable.country, q.country),
          or(isNull(railRateTable.validFrom), lte(railRateTable.validFrom, q.date)),
          or(isNull(railRateTable.validTo), gte(railRateTable.validTo, q.date)),
          place,
        ),
      )
      .orderBy(asc(tariffTable.name), asc(railRateTable.rowNo), asc(railRateTable.postcodeFrom), asc(railRateTable.id));
  }

  // ── Collections ──

  /** A collections version's price rows, table by table, lightest first. */
  async collectionRates(companyId: string, versionId: string): Promise<CollectionRateRecord[]> {
    return db
      .select()
      .from(collectionRateTable)
      .where(and(eq(collectionRateTable.companyId, companyId), eq(collectionRateTable.versionId, versionId)))
      .orderBy(asc(collectionRateTable.matrix), asc(collectionRateTable.weightToKg), asc(collectionRateTable.rowNo));
  }

  /**
   * The region of a postcode in a version's list: its first row, as the tariff's own calculator takes it.
   * Only of `country` when given: a list of several countries can hold the same 5 digits twice.
   */
  async regionOf(companyId: string, versionId: string, postcode: string, country?: string): Promise<CollectionRegionRecord | null> {
    const [row] = await db
      .select()
      .from(collectionRegionTable)
      .where(
        and(
          eq(collectionRegionTable.companyId, companyId),
          eq(collectionRegionTable.versionId, versionId),
          eq(collectionRegionTable.postcode, postcode),
          country ? eq(collectionRegionTable.country, country) : undefined,
        ),
      )
      .orderBy(asc(collectionRegionTable.rowNo))
      .limit(1);
    return row ?? null;
  }

  /**
   * The km from region `a` to region `b` of a version, or the other way round when the list has only that;
   * null when it has neither. A pair listed twice with other km gives the shortest, so it is the same every time.
   */
  async distanceBetween(companyId: string, versionId: string, a: string, b: string): Promise<number | null> {
    const rows = await db
      .select({ fromRegion: collectionDistanceTable.fromRegion, km: collectionDistanceTable.km })
      .from(collectionDistanceTable)
      .where(
        and(
          eq(collectionDistanceTable.companyId, companyId),
          eq(collectionDistanceTable.versionId, versionId),
          or(
            and(eq(collectionDistanceTable.fromRegion, a), eq(collectionDistanceTable.toRegion, b)),
            and(eq(collectionDistanceTable.fromRegion, b), eq(collectionDistanceTable.toRegion, a)),
          ),
        ),
      )
      .orderBy(asc(collectionDistanceTable.km));
    if (!rows.length) return null;
    // The way round asked for first.
    return (rows.find((r) => r.fromRegion === a) ?? rows[0]!).km;
  }

  /** The zone of a postcode in a version's areas (those of `country` when given): the narrowest area that holds it. */
  async areaOf(companyId: string, versionId: string, postcode: string, country?: string): Promise<AreaZone | null> {
    const [row] = await db
      .select({ zone: collectionAreaTable.zone, country: collectionAreaTable.country })
      .from(collectionAreaTable)
      .where(
        and(
          eq(collectionAreaTable.companyId, companyId),
          eq(collectionAreaTable.versionId, versionId),
          lte(collectionAreaTable.postcodeFrom, postcode),
          gte(collectionAreaTable.postcodeTo, postcode),
          country ? eq(collectionAreaTable.country, country) : undefined,
        ),
      )
      .orderBy(sql`(${collectionAreaTable.postcodeTo}::int - ${collectionAreaTable.postcodeFrom}::int)`, asc(collectionAreaTable.rowNo))
      .limit(1);
    return row ?? null;
  }

  async collectionCounts(companyId: string, versionId: string): Promise<CollectionCounts> {
    const countOf = async (table: typeof collectionRateTable | typeof collectionRegionTable | typeof collectionDistanceTable | typeof collectionAreaTable) => {
      const [{ n }] = await db
        .select({ n: count() })
        .from(table)
        .where(and(eq(table.companyId, companyId), eq(table.versionId, versionId)));
      return n;
    };
    const [rates, regions, distances, areas] = await Promise.all([
      countOf(collectionRateTable),
      countOf(collectionRegionTable),
      countOf(collectionDistanceTable),
      countOf(collectionAreaTable),
    ]);
    return { rates, regions, distances, areas };
  }

  /** The collections versions that price on the day, of tariffs ticked for the freight, with their tariffs. */
  async collectionCandidates(companyId: string, freightMode: CollectionFreightMode, date: string): Promise<CollectionCandidate[]> {
    return db
      .select({ version: tariffVersionTable, tariff: tariffTable })
      .from(tariffVersionTable)
      .innerJoin(tariffTable, eq(tariffTable.id, tariffVersionTable.tariffId))
      .where(
        and(
          eq(tariffTable.companyId, companyId),
          isNull(tariffTable.deletedAt),
          eq(tariffTable.mode, "collection"),
          sql`${freightMode} = ANY(${tariffTable.freightModes})`,
          live(companyId),
          eq(tariffVersionTable.status, "active"),
          lte(tariffVersionTable.validFrom, date),
          or(isNull(tariffVersionTable.validTo), gte(tariffVersionTable.validTo, date)),
        ),
      )
      .orderBy(asc(tariffTable.name));
  }

  // ── Ocean ──

  /** An ocean version's port names and what they mean: those still to match first, then by side and name. */
  async oceanPorts(companyId: string, versionId: string): Promise<OceanPortRecord[]> {
    return db
      .select()
      .from(oceanPortTable)
      .where(and(eq(oceanPortTable.companyId, companyId), eq(oceanPortTable.versionId, versionId)))
      .orderBy(sql`${oceanPortTable.status} <> 'pending'`, asc(oceanPortTable.side), asc(oceanPortTable.name));
  }

  /** How many of an ocean version's port names are still to match. */
  async pendingOceanPorts(companyId: string, versionId: string): Promise<number> {
    const [{ n }] = await db
      .select({ n: count() })
      .from(oceanPortTable)
      .where(and(eq(oceanPortTable.companyId, companyId), eq(oceanPortTable.versionId, versionId), eq(oceanPortTable.status, "pending")));
    return n;
  }

  /**
   * Sets what a port name of the company's draft means: a place a user picked, or none (left out),
   * and the draft's findings with it (`findingsAfter`: the port names left to match change them).
   * The version is locked as a live draft first, so a pick cannot land on a version approved or
   * discarded meanwhile; the refusal says which of the two went wrong. The findings are worked out
   * from the version as stored under that lock, in the same transaction: a layout read again by
   * another user meanwhile (relayout, which writes the version) has its findings - errors too -
   * kept, never overwritten from what was read before.
   */
  async setOceanPort(
    companyId: string,
    versionId: string,
    side: "pol" | "pod",
    name: string,
    code: string | null,
    findingsAfter: OceanFindingsAfterPick,
  ): Promise<SetOceanPortResult> {
    return db.transaction(async (tx): Promise<SetOceanPortResult> => {
      const [draft] = await tx
        .select({ id: tariffVersionTable.id, findings: tariffVersionTable.findings })
        .from(tariffVersionTable)
        .where(and(eq(tariffVersionTable.id, versionId), live(companyId), eq(tariffVersionTable.status, "draft")))
        .for("update");
      if (!draft) return { ok: false, reason: "not_draft" };
      const [port] = await tx
        .update(oceanPortTable)
        .set({ code, status: code ? "manual" : "skipped" })
        .where(and(eq(oceanPortTable.companyId, companyId), eq(oceanPortTable.versionId, versionId), eq(oceanPortTable.side, side), eq(oceanPortTable.name, name)))
        .returning();
      if (!port) return { ok: false, reason: "no_such_name" };
      const [{ pending }] = await tx
        .select({ pending: count() })
        .from(oceanPortTable)
        .where(and(eq(oceanPortTable.companyId, companyId), eq(oceanPortTable.versionId, versionId), eq(oceanPortTable.status, "pending")));
      const { findings, totals } = findingsAfter(draft.findings, pending);
      await tx
        .update(tariffVersionTable)
        .set({ findings, errorCount: totals.errors, warningCount: totals.warnings, updatedAt: new Date() })
        .where(and(eq(tariffVersionTable.id, versionId), eq(tariffVersionTable.companyId, companyId)))
        .returning({ id: tariffVersionTable.id });
      return { ok: true, port };
    });
  }

  /** The port names users picked or left out on the tariff's versions, newest first: the next upload takes them over. */
  async oceanPicks(companyId: string, tariffId: string): Promise<OceanPick[]> {
    return db
      .select({ side: oceanPortTable.side, name: oceanPortTable.name, countryHint: oceanPortTable.countryHint, code: oceanPortTable.code, status: oceanPortTable.status })
      .from(oceanPortTable)
      .innerJoin(tariffVersionTable, eq(tariffVersionTable.id, oceanPortTable.versionId))
      .where(
        and(
          eq(oceanPortTable.companyId, companyId),
          live(companyId),
          eq(tariffVersionTable.tariffId, tariffId),
          inArray(oceanPortTable.status, ["manual", "skipped"]),
        ),
      )
      .orderBy(desc(tariffVersionTable.versionNo));
  }

  /** A page of an ocean version's rates in table and sheet order, searched by the ports' names and codes and the transshipment port. */
  async oceanRates(companyId: string, versionId: string, filter: OceanRateFilter): Promise<RowPage<OceanRateWithPorts>> {
    const clauses = [eq(oceanRateTable.companyId, companyId), eq(oceanRateTable.versionId, versionId)];
    if (filter.table !== undefined) clauses.push(eq(oceanRateTable.tableNo, filter.table));
    const columns = [oceanRateTable.polName, oceanRateTable.podName, oceanRateTable.via, sql`coalesce(${polPort.code}, '')`, sql`coalesce(${podPort.code}, '')`];
    const match = filter.search ? containsAllWords(columns, filter.search) : undefined;
    if (match) clauses.push(match);
    const where = and(...clauses);
    const [rows, [{ total }]] = await Promise.all([
      oceanRatesWithPorts().where(where).orderBy(asc(oceanRateTable.tableNo), asc(oceanRateTable.rowNo), asc(oceanRateTable.polName), asc(oceanRateTable.podName), asc(oceanRateTable.id)).offset(filter.offset).limit(filter.limit),
      db
        .select({ total: count() })
        .from(oceanRateTable)
        .leftJoin(polPort, portOfRate(polPort, "pol", oceanRateTable.polName))
        .leftJoin(podPort, portOfRate(podPort, "pod", oceanRateTable.podName))
        .where(where),
    ]);
    return { rows, total };
  }

  /**
   * For the overnight check of quotes: the versions, and which rail rates still hold. A price is valid until
   * its last day has passed: one that starts later than the day (a quote priced for a date to come) is too,
   * and is told by `startsLater`.
   */
  async quoteRefs(companyId: string, date: string, versionIds: string[], railRateIds: string[]): Promise<{ versions: QuoteVersionRef[]; validRailRates: QuoteRateRef[] }> {
    const later = (validFrom: string | null) => !!validFrom && validFrom > date;
    const versions = versionIds.length
      ? await db
          .select({ version: tariffVersionTable, tariff: tariffTable })
          .from(tariffVersionTable)
          .innerJoin(tariffTable, eq(tariffTable.id, tariffVersionTable.tariffId))
          .where(and(live(companyId), inArray(tariffVersionTable.id, versionIds)))
      : [];
    const rates = railRateIds.length
      ? await db
          .select({ id: railRateTable.id, validFrom: railRateTable.validFrom, validTo: railRateTable.validTo })
          .from(railRateTable)
          .where(
            and(
              eq(railRateTable.companyId, companyId),
              inArray(railRateTable.id, railRateIds),
              or(isNull(railRateTable.validTo), gte(railRateTable.validTo, date)),
            ),
          )
      : [];
    return {
      versions: versions.map(({ version: v, tariff: t }) => ({
        id: v.id,
        tariffId: v.tariffId,
        valid: !t.deletedAt && v.status === "active" && !!v.validFrom && (!v.validTo || v.validTo >= date),
        startsLater: later(v.validFrom),
        validFrom: v.validFrom ?? null,
        validTo: v.validTo ?? null,
        ports: t.ports,
        directions: t.directions,
        freightModes: t.freightModes,
      })),
      validRailRates: rates.map((r) => ({ id: r.id, startsLater: later(r.validFrom), validFrom: r.validFrom ?? null, validTo: r.validTo ?? null })),
    };
  }

  /** The ocean versions that price on the day, of tariffs for the direction, with their tariffs. */
  async oceanCandidates(companyId: string, direction: RailDirection, date: string): Promise<CollectionCandidate[]> {
    return db
      .select({ version: tariffVersionTable, tariff: tariffTable })
      .from(tariffVersionTable)
      .innerJoin(tariffTable, eq(tariffTable.id, tariffVersionTable.tariffId))
      .where(
        and(
          eq(tariffTable.companyId, companyId),
          isNull(tariffTable.deletedAt),
          eq(tariffTable.mode, "ocean"),
          sql`${direction} = ANY(${tariffTable.directions})`,
          live(companyId),
          eq(tariffVersionTable.status, "active"),
          lte(tariffVersionTable.validFrom, date),
          or(isNull(tariffVersionTable.validTo), gte(tariffVersionTable.validTo, date)),
        ),
      )
      .orderBy(asc(tariffTable.name));
  }

  /**
   * The rates of the company's versions to a port of discharge, from one port of loading or (null)
   * any. A port is found by either of its codes: the carrier code a quote may hold (CNSHA) and the
   * code the tariffs match the port's name to (CNSGH), both ways (lib/geo/carrierPorts; review of
   * user council step 3, M2).
   */
  async oceanRoute(companyId: string, versionIds: string[], podCode: string, polCode: string | null): Promise<OceanRateWithPorts[]> {
    if (!versionIds.length) return [];
    return oceanRatesWithPorts()
      .where(
        and(
          eq(oceanRateTable.companyId, companyId),
          inArray(oceanRateTable.versionId, versionIds),
          inArray(podPort.code, samePortCodes(podCode)),
          polCode ? inArray(polPort.code, samePortCodes(polCode)) : sql`${polPort.code} IS NOT NULL`,
        ),
      )
      .orderBy(asc(oceanRateTable.versionId), asc(oceanRateTable.tableNo), asc(oceanRateTable.rowNo));
  }

  /** Our hubs, one per freight mode that has one. */
  async hubs(companyId: string): Promise<CollectionHub[]> {
    const rows = await db.select().from(collectionHubTable).where(eq(collectionHubTable.companyId, companyId));
    return rows.map((r) => ({ freightMode: r.freightMode, postcode: r.postcode, country: r.country, label: r.label }));
  }

  /** Sets the hub of a freight mode. */
  async setHub(companyId: string, hub: CollectionHub, by: string | null): Promise<void> {
    const values = { postcode: hub.postcode, country: hub.country, label: hub.label, updatedAt: new Date(), updatedBy: by };
    await db
      .insert(collectionHubTable)
      .values({ companyId, freightMode: hub.freightMode, ...values })
      .onConflictDoUpdate({ target: [collectionHubTable.companyId, collectionHubTable.freightMode], set: values });
  }

  /** The terminals a version's rows run via, for filtering. */
  async vias(companyId: string, versionId: string): Promise<string[]> {
    const rows = await db
      .selectDistinct({ via: railRateTable.via })
      .from(railRateTable)
      .where(and(eq(railRateTable.companyId, companyId), eq(railRateTable.versionId, versionId), ne(railRateTable.via, "")))
      .orderBy(asc(railRateTable.via));
    return rows.map((r) => r.via);
  }
}

export const tariffRepository = new TariffRepository();
