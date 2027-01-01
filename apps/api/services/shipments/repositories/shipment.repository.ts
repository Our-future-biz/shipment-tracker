import type { CargoDimensionLine, CustomerJob, JobDates } from "../interfaces/interfaces";
import { and, eq, ne, or, ilike, inArray, isNotNull, isNull, notInArray, desc, asc, count, sql, getTableColumns, type SQL } from "drizzle-orm";
import { unionAll, type PgColumn } from "drizzle-orm/pg-core";
import { TenantRepository } from "../../../lib/db/repository";
import { db, type Tx } from "../db/db";
import { shipmentTable, type NewShipmentRecord, type ShipmentRecord } from "../schemas/shipment.schema";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { DATE_MOVED_WINDOW_DAYS } from "../lib/trackingThresholds";
import { ROAD_DEPARTMENT } from "../../../lib/deliveryDated";
import { MANAGERS_DIRECTIONS } from "../lib/managersFilters";
import { BOX_FREIGHT_MODE, NOT_CONSOLIDATED } from "../lib/coLoadingSailing";
import { shipmentAuditTable } from "../schemas/shipmentAudit.schema";
import { shipmentCustomerNoticeTable } from "../schemas/shipmentCustomerNotice.schema";
import { shipmentTrackingEventTable } from "../schemas/shipmentTrackingEvent.schema";
import { shipmentRefCounterRepository, type Tx as CounterTx } from "./shipmentRefCounter.repository";
import { INVOICED_STATUS, jobNumberFor } from "../lib/jobNumber";
import { MASTER_JOB_DIGITS_PATTERN, masterJobNumberForms, masterJobSearchDigits } from "../lib/masterJobNumber";
import { shipmentWriteLock } from "./shipmentWriteLock";
import { lockShipments } from "./rowLocks";
import { againOnDeadlock } from "../../../lib/db/errors";
import { masterJobTable } from "../schemas/masterJob.schema";
import { coLoadingSailingShipmentTable } from "../schemas/coLoadingSailingShipment.schema";
import { coLoadingSailingTable } from "../schemas/coLoadingSailing.schema";
import { coLoadingServiceTable } from "../schemas/coLoadingService.schema";
import { coLoadingSettingTable } from "../schemas/coLoadingSetting.schema";
import { containerTable } from "../schemas/container.schema";
import { shipmentClaimTable } from "../schemas/shipmentClaim.schema";
import { shipmentEventOutboxTable } from "../schemas/shipmentEventOutbox.schema";
import { escapeLike, foldDiacritics, foldSql } from "../../../lib/db/textSearch";
import { CUSTOMS_STATUS_UNRELEASED, NOT_SHOWN_RELEASED, isShownColumn, jobsShowing } from "./shipmentShownSearch";
import { JOB_NUMBER_PATTERN, referenceSearchDigits } from "../../../lib/jobNumber";
import type { PeopleRewrite, ShipmentPeople } from "../lib/people";
import type { LinkedPersonField, UserIdField, UserLinkPlan } from "../lib/userLinks";

// lib/userLinks USER_ID_FIELDS, written again: that file reads lib/personPick, which loads the Encore
// runtime - the repository stays free of it (its tests run without one).
const USER_ID_COLUMN = { personInCharge: "personInChargeUserId", holidayCover: "holidayCoverUserId" } as const satisfies Record<LinkedPersonField, UserIdField>;
import { plainReferenceSearched, plainSalesReference } from "../../../lib/salesReference";
import { plainSalesReferenceSql } from "../../../lib/db/salesReferenceSql";
import { isUuid } from "../../../lib/uuid";
import { BILL_OF_LADING_KEY_PATTERN, billOfLadingKey } from "../../../lib/billOfLading";

/** A new shipment's own fields; the repository sets the company and the job number. */
export type NewShipmentData = Omit<NewShipmentRecord, "companyId" | "jobNumber">;

/** What decides a shipment's reference letters (lib/jobNumber), whether they are final, and the quote it names. */
export type ShipmentReference = Pick<
  ShipmentRecord,
  "id" | "jobNumber" | "freightMode" | "loadType" | "salesNumber" | "jobNumberFinal" | "invoicingStatus" | "bookingNumber"
>;

/**
 * Predicates behind the Shipments overview tiles. Shared by the list filter and
 * the counts endpoint so a tile's number always matches the rows it opens.
 *
 * trade_direction is free text and has been written as both "Import" and
 * "IMPORT" over time, so every comparison against it is case-insensitive.
 */
// The business's calendar day. The database runs in UTC, where CURRENT_DATE would still
// be yesterday for the first hours of a Prague morning.
/**
 * The carrier's release dates of a job, as Shipments → Managers asks for them (Council Outlay 17, D6): its master job's
 * while it is on one - the shipment's own are then its house release alone - else its own. The shipment is named with
 * its table: a select of one table writes a column bare, which inside the subquery would be the master job's.
 */
const carrierDay = (column: "originals_received_date" | "telex_release_received_date" | "delivery_order_date") => {
  const day = sql.identifier(column);
  return sql<string | null>`(CASE WHEN "shipment"."master_job_id" IS NULL THEN "shipment".${day}
    ELSE (SELECT mj.${day} FROM ${masterJobTable} mj WHERE mj.id = "shipment"."master_job_id" AND mj.company_id = "shipment"."company_id") END)::text`;
};
const CARRIER_DAY = {
  originalsReceivedDate: carrierDay("originals_received_date"),
  telexReleaseReceivedDate: carrierDay("telex_release_received_date"),
  deliveryOrderDate: carrierDay("delivery_order_date"),
};

/**
 * What the Shipments search looks in: the parties and the route, every reference a shipment is
 * known by (B/Ls, booking, customer's and sales references, MRN, warehouse and release
 * references), the transport (vessel, voyage, line, agent), the cargo, its master job's MCZ and
 * its container numbers.
 */
const MCZ_TEXT = sql`(SELECT ${masterJobTable.mczNumber} FROM ${masterJobTable} WHERE ${masterJobTable.id} = ${shipmentTable.masterJobId})`;
const containerText = (column: PgColumn) =>
  sql`(SELECT string_agg(${column}, ' ') FROM ${containerTable} WHERE ${containerTable.shipmentId} = ${shipmentTable.id} AND ${containerTable.deletedAt} IS NULL)`;

const SEARCHED_TEXT = [
  shipmentTable.jobNumber,
  shipmentTable.shipper,
  shipmentTable.consignee,
  shipmentTable.customer,
  shipmentTable.pol,
  shipmentTable.pod,
  shipmentTable.origin,
  shipmentTable.destination,
  shipmentTable.personalReference,
  shipmentTable.customerReference,
  shipmentTable.salesNumber,
  shipmentTable.bookingNumber,
  shipmentTable.houseBolNumber,
  shipmentTable.masterBolNumber,
  shipmentTable.switchBolNumber,
  shipmentTable.mrn,
  shipmentTable.warehouseReference,
  shipmentTable.releaseReference,
  shipmentTable.redeliveryReference,
  shipmentTable.vessel,
  shipmentTable.voyage,
  shipmentTable.shippingLine,
  shipmentTable.agent,
  shipmentTable.cargoDescription,
  shipmentTable.hsCode,
  MCZ_TEXT,
  containerText(containerTable.containerNumber),
];

// The Load Type as the grid shows it: by Air Freight a Full Load reads "Single Shipment" (it is
// still stored as Full Load), the web's loadTypeLabel.
const LOAD_TYPE_TEXT = sql`CASE WHEN ${shipmentTable.loadType} = 'Full Load' AND ${shipmentTable.freightMode} ~* '^air'
  THEN 'Single Shipment' ELSE ${shipmentTable.loadType} END`;

const SHIPMENT_COLUMNS: Record<string, PgColumn> = getTableColumns(shipmentTable);
/** Grid columns whose text is not a shipment column of the same name, or not as it is stored. */
const RELATED_TEXT: Record<string, SQL> = {
  masterJob: MCZ_TEXT,
  containerNumber: containerText(containerTable.containerNumber),
  sealNumber: containerText(containerTable.sealNumber),
  loadType: LOAD_TYPE_TEXT,
};

/** The person columns the grid shows by the user's name (user council x4), stored by e-mail alone: USER_ID_COLUMN's. */
const PERSON_SEARCH_COLUMNS: ReadonlySet<string> = new Set(Object.keys(USER_ID_COLUMN));

/** The company's users' names by e-mail in lower case, for a search in a person column. */
export type SearchPeopleNames = ReadonlyMap<string, string>;

// A searched word (as searchTokens gives it: folded, escaped for LIKE) as typed.
const unescapedWord = (word: string) => word.replace(/\\([\\%_])/g, "$1");

/**
 * A word typed for a person by the name the grid shows (mock council S7-5): the users whose name
 * holds the word are found in JavaScript, and the person columns are compared with their e-mails,
 * as bound parameters - one comparison per word, not the names in the SQL. A person column still
 * holds its stored text too (an e-mail, a legacy "e-mail — Name"), which the text search reads.
 * Undefined when no user's name holds it.
 */
export function personNameMatch(columns: readonly PgColumn[], names: SearchPeopleNames, word: string): SQL | undefined {
  const plain = unescapedWord(word);
  if (!columns.length || !plain) return undefined;
  const emails = [...names].filter(([, name]) => foldDiacritics(name).includes(plain)).map(([email]) => email);
  if (!emails.length) return undefined;
  const list = sql.join(
    emails.map((email) => sql`${email}`),
    sql`, `,
  );
  return sql`(${sql.join(
    columns.map((column) => sql`${personEmailOf(column)} IN (${list})`),
    sql` OR `,
  )})`;
}

/**
 * The text of the grid columns the user has chosen, as the Shipments search looks in it: a
 * shipment column as stored, a date as the grid shows it (DD.MM.YYYY), the master job's MCZ
 * and the containers' numbers and seals (a person column also by the user's name: searchMatch).
 * Left out: the columns whose shown value comes from the job's rows and documents (searchMatch asks
 * for them by jobsShowing), one worked out in the browser (weeks, profit) and an unknown key;
 * the Internal Reference is always searched.
 */
export function searchedColumns(keys: string[]): (PgColumn | SQL)[] {
  const text: (PgColumn | SQL)[] = [shipmentTable.jobNumber];
  for (const key of new Set(keys)) {
    if (key === "jobNumber" || isShownColumn(key)) continue;
    const related = Object.hasOwn(RELATED_TEXT, key) ? RELATED_TEXT[key] : undefined;
    if (related) {
      text.push(related);
      continue;
    }
    const column = Object.hasOwn(SHIPMENT_COLUMNS, key) ? SHIPMENT_COLUMNS[key] : undefined;
    if (!column) continue;
    // Handled By / Holiday Cover as the all-fields search reads them: never the e-mail's domain, which
    // every job of the company's people shares (group recheck S22-019).
    if (PERSON_SEARCH_COLUMNS.has(key)) {
      text.push(personSearchText(column));
      continue;
    }
    // A date and its time kept as text: also as the grid shows it (22.12.2026 10:00).
    if (key === "customsDeadline") {
      text.push(column, sql`regexp_replace(${column}, '^([0-9]{4})-([0-9]{2})-([0-9]{2})', '\\3.\\2.\\1')`);
      continue;
    }
    const type = column.getSQLType();
    if (type === "text") text.push(column);
    else if (type === "date") text.push(sql`to_char(${column}, 'DD.MM.YYYY')`);
    else if (type.startsWith("numeric") || type === "integer") text.push(sql`${column}::text`);
  }
  return text;
}

// The digits of a shipment's reference, whatever its letters (lib/jobNumber); null for other text.
const JOB_NUMBER_DIGITS = sql`substring(${shipmentTable.jobNumber} from ${sql.raw(`'${JOB_NUMBER_PATTERN}'`)})`;

// A word typed as a reference also finds the job by its number, whatever its letters are now: the
// letters follow the Freight Mode and Load Type, so CZ00000023 finds CZFCL00000023, and CZFCL…
// finds the job that is CZLCL… since. Digits still being typed find the numbers they start.
const sameJobNumber = (word: string): SQL | undefined => {
  const digits = referenceSearchDigits(word);
  return digits === null ? undefined : sql`${JOB_NUMBER_DIGITS} LIKE ${`${digits}%`}`;
};

// The same for its master job: MCZ00000007, from before its Load Type gave it letters, finds the shipments of MCZCONSOL00000007 (MJ30-0337).
const sameMczNumber = (word: string): SQL | undefined => {
  const digits = masterJobSearchDigits(word);
  return digits === null ? undefined : sql`substring(${MCZ_TEXT} from ${sql.raw(`'${MASTER_JOB_DIGITS_PATTERN}'`)}) LIKE ${`${digits}%`}`;
};

// And for the quote it names, whatever letters either is written with: an invoiced shipment keeps its Sales Reference when the quote's letters change.
const sameSalesNumber = (word: string): SQL | undefined => {
  const plain = plainReferenceSearched(word);
  return plain === null ? undefined : sql`${PLAIN_SALES_NUMBER} LIKE ${`${plain}%`}`;
};

/** The person columns of the list's "all fields" search: Handled By and Holiday Cover. */
const PERSON_COLUMNS = [...PERSON_SEARCH_COLUMNS].map((key) => SHIPMENT_COLUMNS[key]!);

// A person column's stored text as the "all fields" search reads it (Shipments review): the e-mail's
// local part ("eva.mala" of "eva.mala@cto-logistics.cz") and a legacy name after it ("e-mail — Name"),
// never the domain - "logistics" would find every job the company's people handle.
const personSearchText = (column: PgColumn): SQL =>
  sql`concat_ws(' ', split_part(split_part(${column}, ' — ', 1), '@', 1), split_part(${column}, ' — ', 2))`;
const PERSON_TEXT = PERSON_COLUMNS.map(personSearchText);

// A word typed with an "@" is an e-mail being typed: that one is looked for in the whole stored text
// of Handled By and Holiday Cover, domain and all ("jan@firma" finds the jobs of jan@firma.cz).
const personEmailMatch = (word: string, columns: readonly PgColumn[] = PERSON_COLUMNS): SQL | undefined =>
  word.includes("@") && columns.length ? sql`(${sql.join(columns.map((column) => sql`${foldSql(sql`${column}`)} LIKE ${`%${word}%`}`), sql` OR `)})` : undefined;

/**
 * The Shipments search: every word typed, in the chosen grid columns (searchedColumns) or else in
 * SEARCHED_TEXT, without regard to diacritics or case - a reference also by its number. With the
 * users' `names` (the Shipments list; the main search sends none), a word also finds a chosen
 * person column - or, searching all fields, Handled By and Holiday Cover, their stored text
 * searched as well but for an e-mail's domain (personSearchText) unless the word is an e-mail
 * typed (personEmailMatch) - by the user's name the grid shows (mock council S7-5). A column whose
 * value comes from the job's rows and documents is searched as it shows (shipmentShownSearch), read
 * from the rows of `companyId`; all fields take the cargo rows' descriptions and HS codes in.
 */
export function searchMatch(companyId: string, search: string, columnKeys?: string[], names?: SearchPeopleNames): SQL | undefined {
  const chosen = !!columnKeys?.length;
  const people = !names ? [] : chosen ? [...new Set(columnKeys)].filter((key) => PERSON_SEARCH_COLUMNS.has(key)).map((key) => SHIPMENT_COLUMNS[key]!) : PERSON_COLUMNS;
  const text = chosen ? searchedColumns(columnKeys) : names ? [...SEARCHED_TEXT, ...PERSON_TEXT] : SEARCHED_TEXT;
  const chosenPeople = chosen ? [...new Set(columnKeys)].filter((key) => PERSON_SEARCH_COLUMNS.has(key)).map((key) => SHIPMENT_COLUMNS[key]!) : [];
  return jobsShowing(companyId, search, text, chosen ? columnKeys : undefined, (word) => [
    sameJobNumber(word),
    !chosen || columnKeys.includes("masterJob") ? sameMczNumber(word) : undefined,
    !chosen || columnKeys.includes("salesNumber") ? sameSalesNumber(word) : undefined,
    names ? personNameMatch(people, names, word) : undefined,
    // Chosen columns: an e-mail typed is looked for in the chosen person columns only.
    chosen ? personEmailMatch(word, chosenPeople) : names ? personEmailMatch(word) : undefined,
  ]);
}

/**
 * What a search lists first (MJ30, N16): a job one of whose searched fields is the text typed, then one that holds it
 * as it is typed, then those the words are only spread over - "Hromada 001" before a job with both somewhere.
 */
export function closestFirst(search: string): SQL {
  const typed = search.trim().replace(/\s+/g, " ").slice(0, 200);
  const same = sql`lower(${typed}) IN (${sql.join(SEARCHED_TEXT.map((column) => sql`lower(${column})`), sql`, `)})`;
  if (!typed.includes(" ")) return sql`CASE WHEN ${same} THEN 0 ELSE 1 END`;
  const fields = sql`concat_ws(chr(10), ${sql.join(SEARCHED_TEXT.map((column) => sql`${column}`), sql`, `)})`;
  return sql`CASE WHEN ${same} THEN 0 WHEN ${foldSql(fields)} LIKE ${`%${escapeLike(foldDiacritics(typed))}%`} THEN 1 ELSE 2 END`;
}

/** What the search finds in the shipments, or by the ids another service found; nothing searched stays nothing. */
const orFoundIds = (match: SQL | undefined, ids: readonly string[] | undefined): SQL | undefined =>
  match && ids?.length ? or(match, inArray(shipmentTable.id, [...ids])) : match;

const TODAY = sql`(now() AT TIME ZONE 'Europe/Prague')::date`;

// Relevant date: export -> departure, otherwise arrival.
const RELEVANT_ETA = sql`CASE WHEN lower(${shipmentTable.tradeDirection}) = 'export'
       THEN ${shipmentTable.estimatedDeparture}
       ELSE ${shipmentTable.estimatedArrival} END`;

// What is due on a shipment - the dates behind "Needs Attention" - is judged in TypeScript, on one
// rule set with Shipments → Managers (lib/needsAttention, lib/managersCockpit cutoffsOf): the two
// cards, the Overview tile's count and the list the tile opens all come from it. No statement
// here says what is due; needsAttentionCandidates only bounds what those rules read.

// A cancelled shipment drops out of every count, deadline and warning.
const NOT_CANCELLED = sql`${shipmentTable.status} IS DISTINCT FROM ${CANCELLED_STATUS}`;

const ACTIVE = sql`${shipmentTable.invoicingStatus} IS DISTINCT FROM 'Invoiced' AND ${NOT_CANCELLED}`;

// An ETD or ETA that moved lately, by somebody or by the app. EXISTS bounded by date: the audit log
// is the longest table here, and this runs inside the list's and the tiles' own queries.
const DATE_MOVED_LATELY = sql`EXISTS (
  SELECT 1 FROM ${shipmentAuditTable} moved
  WHERE moved.shipment_id = ${shipmentTable.id}
    AND moved.field IN ('estimatedDeparture', 'estimatedArrival')
    AND moved.changed_at >= now() - make_interval(days => ${DATE_MOVED_WINDOW_DAYS}::int)
    AND COALESCE(moved.old_value, '') <> '' AND COALESCE(moved.new_value, '') <> ''
    AND moved.old_value <> moved.new_value
)`;

// A job no longer active is the managers' for its claims only while a cargo claim on it is open
// (X8): its notice deadline and suit time bar run on after the job is billed or cancelled. The
// Claim field alone would not do - an open claim on costs says Yes too, and Accounts Payable raises
// those on invoiced jobs - so it is asked of the claims themselves, by the statuses
// shipmentClaimRepository.openCargoClaimsByShipmentIds reads (lib/cargoClaim isOpenClaim). Any open one
// counts, whatever is filled in on it, as for the Claim field (shipmentClaimRepository syncShipmentFlag).
const HAS_OPEN_CARGO_CLAIM = sql`EXISTS (
  SELECT 1 FROM ${shipmentClaimTable} cargo_claim
  WHERE cargo_claim.shipment_id = ${shipmentTable.id}
    AND cargo_claim.company_id = ${shipmentTable.companyId}
    AND cargo_claim.deleted_at IS NULL
    AND cargo_claim.kind = 'cargo'
    AND cargo_claim.status IN ('open', 'notified', 'with_insurer')
)`;

// The jobs Shipments → Managers shows for a claim: an active one whose Claim field says Yes, and one
// no longer active - Invoiced or cancelled - that says Yes for an open cargo claim (HAS_OPEN_CARGO_CLAIM).
const MANAGERS_CLAIM = sql`${shipmentTable.claim} = 'Yes' AND ((${ACTIVE}) OR ${HAS_OPEN_CARGO_CLAIM})`;

// The Overview tile "Needs Attention" is not among these: what is due is judged in TypeScript
// (lib/needsAttention), and its list is asked for by ids (attentionMatch).
const TILE_PREDICATES = {
  active: ACTIVE,
  etamoved: sql`${ACTIVE} AND ${DATE_MOVED_LATELY}`,
  // Opened from Shipments → Managers, whose tile counts the same in TypeScript (lib/managersCockpit),
  // on the rows of managersCockpitRows and managersCockpitClaimOnlyRows. Its cut-off and booking
  // tiles have no list filter: they are judged by rules no statement here repeats, and narrow the
  // cockpit's own cards instead. An open cargo claim outlives the job's billing and its cancelling
  // (X8): an Invoiced or cancelled job with one is listed too, not one with a claim on costs only.
  claims: MANAGERS_CLAIM,
  import: sql`lower(${shipmentTable.tradeDirection}) = 'import' AND ${NOT_CANCELLED}`,
  export: sql`lower(${shipmentTable.tradeDirection}) = 'export' AND ${NOT_CANCELLED}`,
  week: sql`${RELEVANT_ETA} IS NOT NULL
    AND date_trunc('week', ${RELEVANT_ETA}) = date_trunc('week', ${TODAY})
    AND ${NOT_CANCELLED}`,
  nextweek: sql`${RELEVANT_ETA} IS NOT NULL
    AND date_trunc('week', ${RELEVANT_ETA}) = date_trunc('week', ${TODAY} + 7)
    AND ${NOT_CANCELLED}`,
} as const;

export type TileId = keyof typeof TILE_PREDICATES;

/** The rows a tile of this id opens; undefined for "all", for "attention" (see attentionMatch) and for an id that is no tile. */
export function tilePredicate(tile: string | undefined): SQL | undefined {
  return tile && Object.hasOwn(TILE_PREDICATES, tile) ? TILE_PREDICATES[tile as TileId] : undefined;
}

/** The list's tile filter that is answered by ids instead of a predicate. */
export const ATTENTION_TILE = "attention";

/**
 * The rows the Overview tile "Needs Attention" opens: the jobs the rule named (lib/needsAttention
 * urgentIds, worked out by the service for this request). With none it finds nothing - never
 * everything, which a missing filter would.
 */
export function attentionMatch(ids: readonly string[] | undefined): SQL {
  return ids?.length ? inArray(shipmentTable.id, [...ids]) : sql`false`;
}

// Who a person field names: the e-mail, before the name an old value may carry after it
// ("a@b.cz — Name"), trimmed and lower-cased - lib/shipmentEditRule personEmail, in SQL. btrim
// alone takes off spaces only; JavaScript's trim() also takes what typed or pasted text carries
// (tab, line feed, carriage return, no-break space), so those are named.
const TRIMMED_WHITESPACE = " \t\n\r\u00a0";
const personEmailOf = (column: PgColumn) => sql`lower(btrim(split_part(${column}, ' — ', 1), ${TRIMMED_WHITESPACE}))`;

/** The value of the list's Handled By filter that asks for the jobs nobody handles. */
// A legacy Handled By typed as "nobody" collides with this word and cannot be asked for: accepted, new values are user e-mails.
const HANDLED_BY_NOBODY = "nobody";

/**
 * The list's Handled By filter: the jobs whose Handled By names this e-mail (in any case), or
 * with "nobody" the jobs it names nobody on. Undefined when nothing is asked for.
 */
export function handledByMatch(handledBy: string | undefined): SQL | undefined {
  const asked = (handledBy ?? "").trim().toLowerCase();
  if (!asked) return undefined;
  return sql`${personEmailOf(shipmentTable.personInCharge)} = ${asked === HANDLED_BY_NOBODY ? "" : asked}`;
}

/**
 * The list's "My jobs" (mock council S9-1): the jobs whose Handled By or Holiday Cover names this
 * e-mail (in any case), read as handledByMatch reads a person. Undefined when nothing is asked for.
 */
export function jobsOfMatch(email: string | undefined): SQL | undefined {
  const asked = (email ?? "").trim().toLowerCase();
  if (!asked) return undefined;
  return sql`(${personEmailOf(shipmentTable.personInCharge)} = ${asked} OR ${personEmailOf(shipmentTable.holidayCover)} = ${asked})`;
}

// How a job travels - lib/trackingEvents freightKindOf, in SQL. Keep the two the same, rule for rule:
//   road  a Trucking job (Trade Direction Domestic, or the Road Department: lib/deliveryDated
//         isDeliveryDated, both trimmed, in any case), or "road" anywhere in the Freight Mode;
//   air   otherwise, a Freight Mode that starts with "air";
//   rail  otherwise, one that starts with "rail";
//   sea   everything else - a job with no Freight Mode too.
// tests/db/managersListFilters.db.test.ts reads the same rows both ways.
const IS_TRUCKING_JOB = sql`(${shipmentTable.tradeDirection} ~* '^\\s*domestic\\s*$' OR ${shipmentTable.department} ~* ${`^\\s*${ROAD_DEPARTMENT}\\s*$`})`;
const IS_ROAD = sql`(${IS_TRUCKING_JOB} OR ${shipmentTable.freightMode} ~* 'road')`;
const IS_AIR = sql`${shipmentTable.freightMode} ~* '^\\s*air'`;
const IS_RAIL = sql`${shipmentTable.freightMode} ~* '^\\s*rail'`;
const MODE_PREDICATES = {
  road: IS_ROAD,
  air: sql`(NOT ${IS_ROAD} AND ${IS_AIR})`,
  rail: sql`(NOT ${IS_ROAD} AND ${IS_RAIL})`,
  sea: sql`(NOT ${IS_ROAD} AND NOT ${IS_AIR} AND NOT ${IS_RAIL})`,
} as const;

export type ModeFilterId = keyof typeof MODE_PREDICATES;

/** The list's mode filter (sea | air | rail | road); undefined for anything else, "all" among it. */
export function modeMatch(mode: string | undefined): SQL | undefined {
  return mode && Object.hasOwn(MODE_PREDICATES, mode) ? MODE_PREDICATES[mode as ModeFilterId] : undefined;
}

/** The Trade Directions the list's direction filter takes: Shipments → Managers' own, but "all". */
const LIST_DIRECTIONS: readonly string[] = MANAGERS_DIRECTIONS.filter((direction) => direction !== "all");

/**
 * The list's Trade Direction filter (import | export | domestic, in any case): the jobs whose Trade
 * Direction is that one, trimmed and in any case - lib/managersCockpit inDirection, in SQL, so a
 * tile of Shipments → Managers opens the rows it counted. The stored value is trimmed of what
 * JavaScript's trim() takes off, as Handled By's is. Undefined for anything else, "all" among it.
 */
export function directionMatch(direction: string | undefined): SQL | undefined {
  const asked = (direction ?? "").trim().toLowerCase();
  if (!LIST_DIRECTIONS.includes(asked)) return undefined;
  return sql`lower(btrim(${shipmentTable.tradeDirection}, ${TRIMMED_WHITESPACE})) = ${asked}`;
}

/**
 * The list's Service Name filter: the jobs whose Service Name is this one, trimmed and in any case
 * (a Service Name typed before it was a list may differ in either). A Co-Loading service shows
 * the shipments of its own Service Name this way. Undefined when none is asked for.
 */
export function serviceNameMatch(serviceName: string | undefined): SQL | undefined {
  const asked = (serviceName ?? "").trim().toLowerCase();
  if (!asked) return undefined;
  return sql`${serviceNameKey()} = ${asked}`;
}

/**
 * A shipment's Service Name as a Co-Loading service is matched to it: trimmed of what typed or
 * pasted text carries and in lower case, beside the service's own name trimmed and lower-cased in
 * JavaScript. One rule for the service's page (serviceNameMatch) and the board's waiting shipments
 * (coLoadingSailing.repository waitingByKind).
 */
export const serviceNameKey = (): SQL => sql`lower(btrim(${shipmentTable.serviceName}, ${TRIMMED_WHITESPACE}))`;

/**
 * A shipment still waiting for a Co-Loading box (Owl Council 2, L3): on no sailing, not cancelled,
 * not yet departed (no Actual Departure), and made on or after the day its company's waiting lists
 * count from (co_loading_setting.waiting_from, the company's own calendar day), when one is set.
 * An old job nobody linked no longer waits for ever; it can still be linked by hand ("none" below).
 * One made before that day that was on a sailing and was taken off it waits again: it is Co-Loading's.
 */
export function waitingForBox(): SQL {
  const link = coLoadingSailingShipmentTable;
  const setting = coLoadingSettingTable;
  return sql`(NOT EXISTS (SELECT 1 FROM ${link} WHERE ${link.shipmentId} = ${shipmentTable.id} AND ${link.companyId} = ${shipmentTable.companyId} AND ${link.deletedAt} IS NULL)
    AND ${shipmentTable.status} IS DISTINCT FROM ${CANCELLED_STATUS}
    AND ${shipmentTable.actualDeparture} IS NULL
    AND ((${shipmentTable.createdAt} AT TIME ZONE 'Europe/Prague')::date >= COALESCE((SELECT ${setting.waitingFrom} FROM ${setting} WHERE ${setting.companyId} = ${shipmentTable.companyId}), '0001-01-01'::date)
      OR EXISTS (SELECT 1 FROM ${link} WHERE ${link.shipmentId} = ${shipmentTable.id} AND ${link.companyId} = ${shipmentTable.companyId} AND ${link.deletedAt} IS NOT NULL)))`;
}

/**
 * The list's Co-Loading sailing filter: the jobs linked to this sailing (its id); with
 * "none" the jobs on no sailing and not cancelled - those a sailing's Link shipments offers; with "waiting" the jobs
 * still waiting for a box (waitingForBox). Undefined for anything else.
 */
export function sailingMatch(sailing: string | undefined): SQL | undefined {
  const asked = (sailing ?? "").trim();
  if (!asked) return undefined;
  const link = coLoadingSailingShipmentTable;
  const onA = (sailingClause: SQL) => sql`EXISTS (SELECT 1 FROM ${link} WHERE ${link.shipmentId} = ${shipmentTable.id} AND ${link.companyId} = ${shipmentTable.companyId} AND ${link.deletedAt} IS NULL${sailingClause})`;
  if (asked === "none") return sql`(NOT ${onA(sql``)} AND ${shipmentTable.status} IS DISTINCT FROM ${CANCELLED_STATUS})`;
  if (asked === "waiting") return waitingForBox();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(asked)) return undefined;
  return onA(sql` AND ${link.sailingId} = ${asked}`);
}

/**
 * The list's filter on what a Co-Loading box takes: the jobs that are not odd ones in a box of a
 * service of this mode (sea_lcl, sea_fcl, air, rail, road) and direction (import, export) -
 * lib/coLoadingSailing oddInBox, in SQL, so a list cut to its newest rows holds only those the box
 * takes. A job with no mode of transport typed is not odd. Undefined when nothing is asked.
 */
export function boxKindMatch(boxMode: string | undefined, boxDirection: string | undefined): SQL | undefined {
  const key = (column: PgColumn) => sql`lower(btrim(${column}, ${TRIMMED_WHITESPACE}))`;
  const mode = (boxMode ?? "").trim();
  const direction = (boxDirection ?? "").trim().toLowerCase();
  const clauses: SQL[] = [];
  if (Object.hasOwn(BOX_FREIGHT_MODE, mode)) clauses.push(sql`${key(shipmentTable.freightMode)} IN ('', ${BOX_FREIGHT_MODE[mode]!.toLowerCase()})`);
  if (mode === "sea_lcl") clauses.push(notInArray(key(shipmentTable.loadType), NOT_CONSOLIDATED.map((load) => load.toLowerCase())));
  if (direction === "import" || direction === "export") clauses.push(sql`${key(shipmentTable.tradeDirection)} <> ${direction === "import" ? "export" : "import"}`);
  return clauses.length > 0 ? and(...clauses) : undefined;
}

/**
 * What the Due in list reads, by the two dates a shipment carries (written back by the
 * warehouse Gate Log). "in" holds the ones not yet received whose ETA Warehouse/HUB is less
 * than 7 days away (or passed), and not cancelled: no cargo comes on a cancelled job.
 */
const WAREHOUSE_PREDICATES = {
  /** Neither received nor released, and not cancelled. */
  stillOut: sql`${shipmentTable.warehouseReceivedDate} IS NULL
    AND ${shipmentTable.warehouseReleasedDate} IS NULL
    AND ${NOT_CANCELLED}`,
  etaNear: sql`(${shipmentTable.etaWarehouse} IS NOT NULL
    AND ${shipmentTable.etaWarehouse} < ${TODAY} + 7)`,
} as const;

/** A job due at the warehouse, with the export sailing it is booked on; null for none. */
export interface DueInRow {
  shipment: ShipmentRecord;
  sailing: { vessel: string; voyage: string; hub: string; cutoffDate: string | null; cutoffTime: string } | null;
}

/**
 * Customs page filters. "urgent": an Urgent shipment whose deadline (a Prague wall time,
 * "YYYY-MM-DD HH:mm") falls within the next 24 hours or has passed, and that customs has
 * not released yet, as the list shows it: a document added after the release takes it back
 * (shipmentShownSearch). A malformed deadline is skipped rather than failing the query.
 */
const CUSTOMS_DEADLINE_AT = sql`CASE WHEN ${shipmentTable.customsDeadline} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}$'
  THEN to_timestamp(${shipmentTable.customsDeadline}, 'YYYY-MM-DD HH24:MI')::timestamp END`;
const CUSTOMS_PREDICATES = {
  urgent: sql`${shipmentTable.customsPriority} = 'Urgent'
    AND ${NOT_SHOWN_RELEASED}
    AND ${NOT_CANCELLED}
    AND ${CUSTOMS_DEADLINE_AT} < (now() AT TIME ZONE 'Europe/Prague') + interval '24 hours'`,
} as const;

export type CustomsFilterId = keyof typeof CUSTOMS_PREDICATES;

/** What a master job is, for the shipments likely to go on it; "" where nothing says. */
export interface LinkTarget {
  pol: string;
  pod: string;
  loadType: string;
  freightMode: string;
  tradeDirection: string;
}

// A place by the code in its last brackets ("Shanghai (CNSHA)"), without one by its text (the web's master-jobs/_lib/linkPick placeKey).
const PLACE_CODE = String.raw`\(([^()]+)\)\s*$`;
const placeKey = (value: SQL): SQL => sql`upper(trim(COALESCE(substring(${value} from ${PLACE_CODE}::text), ${value}, '')))`;
const firstWord = (value: SQL): SQL => sql`replace(split_part(lower(trim(COALESCE(${value}, ''))), ' ', 1), 'ocean', 'sea')`;

/**
 * Which shipments a master job's linking window lists first (Council Outlay 17, H6): 0 on no master job, of its Load Type,
 * Freight Mode and Trade Direction and on its route; 1 the same on another route; 2 not of its kind; 3 cancelled, or on another master job.
 * Only an order: what may be linked is lib/masterJobKind's to say.
 */
export function likelyRank(target: LinkTarget): SQL {
  const ports = ([[shipmentTable.pol, target.pol], [shipmentTable.pod, target.pod]] as const).filter(([, port]) => port.trim());
  const sameRoute = ports.length > 0 ? sql.join(ports.map(([column, port]) => sql`${placeKey(sql`${column}`)} = ${placeKey(sql`${port}::text`)}`), sql` AND `) : sql`false`;
  const fits = (own: SQL, wanted: SQL, given: string) => (given.trim() ? sql`(${own} = '' OR ${own} = ${wanted})` : sql`true`);
  const kind = fits(sql`lower(trim(COALESCE(${shipmentTable.loadType}, '')))`, sql`lower(trim(${target.loadType}::text))`, target.loadType);
  const mode = fits(firstWord(sql`${shipmentTable.freightMode}`), firstWord(sql`${target.freightMode}::text`), target.freightMode);
  const direction = fits(sql`lower(trim(COALESCE(${shipmentTable.tradeDirection}, '')))`, sql`lower(trim(${target.tradeDirection}::text))`, target.tradeDirection);
  return sql`CASE WHEN ${shipmentTable.masterJobId} IS NOT NULL OR ${shipmentTable.status} = ${CANCELLED_STATUS} THEN 3 WHEN NOT (${kind} AND ${mode} AND ${direction}) THEN 2 WHEN ${sameRoute} THEN 0 ELSE 1 END`;
}

export interface ShipmentListFilters {
  /** Overview tile filter: active | attention | etamoved | import | export | week | nextweek, and Shipments → Managers' claims */
  tile?: string;
  /** With tile "attention": the jobs Needs Attention's URGENT list names, worked out by the service (lib/needsAttention). */
  attentionIds?: readonly string[];
  /** Handled By: an e-mail (in any case), or "nobody" for the jobs with nobody in it. */
  handledBy?: string;
  /** "My jobs": an e-mail (in any case) in Handled By or in Holiday Cover (jobsOfMatch). */
  jobsOf?: string;
  /** How the job travels: sea | air | rail | road (lib/trackingEvents freightKindOf). */
  mode?: string;
  /** Trade Direction: import | export | domestic, in any case (lib/managersCockpit inDirection). */
  direction?: string;
  /** Service Name, trimmed and in any case (serviceNameMatch): a Co-Loading service's shipments. */
  serviceName?: string;
  /** A Co-Loading sailing's id: the jobs linked to it; "none": the jobs on no sailing, not cancelled (sailingMatch). */
  sailing?: string;
  /** A Co-Loading service's mode and direction: only the jobs its box takes (boxKindMatch). */
  boxMode?: string;
  boxDirection?: string;
  customerId?: string;
  /** The houses of the master job with this MCZ number. */
  masterJobMcz?: string;
  /** Only the jobs not on this master job (its id). */
  notOnMasterJob?: string;
  /** With notOnMasterJob: those likely to go on it first; the service reads what the master job is (likelyFor). */
  likelyFirst?: boolean;
  likelyFor?: LinkTarget;
  status?: string;
  /** UI status bucket — a coarse grouping over the many free-text status values. */
  statusBucket?: string;
  /** Customs page: urgent */
  customs?: string;
  /** Invoicing page: all (released for billing or invoiced, not cancelled) | billing (To bill) | not-invoiced | invoiced (Invoicing Status) | unbilled-arrivals (invoicingPredicate) */
  invoicing?: string;
  /** With invoicing "all" / "billing": the jobs with an open invoice and a charge on no invoice, named by the service (from invoicing). */
  lateChargeIds?: readonly string[];
  /** With invoicing "all" / "billing": the jobs whose only invoices are credited or cancelled, with a charge to bill again (from invoicing). */
  creditedJobIds?: readonly string[];
  search?: string;
  /** The grid columns (their keys) the search looks in; without them, SEARCHED_TEXT. */
  searchColumns?: string[];
  /** The users' names by e-mail, when a person column or all fields are searched (searchMatch). */
  searchPeopleNames?: SearchPeopleNames;
  /** Jobs the search finds by what another service keeps of them (their customs invoice's number). */
  foundIds?: readonly string[];
  limit: number;
  offset: number;
  sortDirection: "asc" | "desc";
}

// Invoicing page queue. "Billing" is the Shipment Status operations set when a job is ready to
// be invoiced (stored with its direction); Invoicing Status is Invoiced / Not Invoiced.
// A job reaches the Invoicing page once operations release it (Billing), once it is invoiced, once its tax date
// has passed (Unbilled arrivals) - or, whatever its status, once it has an open invoice and a charge on no invoice
// (User Council B4, owner's answer Q9: issuing before Billing is allowed, so such a job may never have been
// released; the service names these jobs, from invoicing, as lateChargeIds) - or its invoice was credited or
// cancelled and its charges wait to be billed again (creditedJobIds): such a job may never have been Billing either.
// "Billed" on a job that reads Not Invoiced - set by hand before that was refused, or put back to Not Invoiced by a
// manager - is still to bill: every released status that starts with "bill" is taken in, so together with the unbilled
// arrivals (the ones that don't) no job past its tax date is in no list.
type InvoicingFilterId = "all" | "billing" | "not-invoiced" | "invoiced" | "unbilled-arrivals";
const RELEASED_STATUS = sql`${shipmentTable.status} ILIKE 'bill%'`;
const INVOICED = sql`${shipmentTable.invoicingStatus} = 'Invoiced'`;
// The date a job is taxed by has come: ATA, ATD by direction, or the delivery of a job dated by it - a day still to
// come, typed ahead, is not it yet.
// Operations hasn't released it yet, so the page's other views don't show it.
const IS_DELIVERY_DATED = sql`(lower(${shipmentTable.tradeDirection}) = 'domestic' OR lower(${shipmentTable.department}) = ${ROAD_DEPARTMENT.toLowerCase()})`;
const TAX_DATE_REACHED = sql`CASE
  WHEN ${IS_DELIVERY_DATED} THEN ${shipmentTable.actualDeliveryDate} <= ${TODAY}
  WHEN lower(${shipmentTable.tradeDirection}) = 'export' THEN ${shipmentTable.actualDeparture} <= ${TODAY}
  ELSE ${shipmentTable.actualArrival} <= ${TODAY} END`;
const UNBILLED_ARRIVAL = sql`${TAX_DATE_REACHED} AND ${shipmentTable.status} NOT ILIKE 'bill%' AND ${ACTIVE}`;

/**
 * The Invoicing page's lists. "To bill": released (Billing, or Billed without being Invoiced) and not invoiced yet,
 * every job with a charge added after its invoice (`lateChargeIds`, Q9), and every job whose invoice was credited or
 * cancelled and whose charges wait to be billed again (`creditedJobIds`; a cancelled job is not one). "All" (owner's decision, a434fd85): released for billing or invoiced,
 * cancelled ones left out - now with To bill's late-charge jobs too (Q9). The unbilled arrivals are not released, so
 * they stay their own tab and are not in All. With no late-charge jobs named, none is added - never everything.
 */
export function invoicingPredicate(filter: string, lateChargeIds?: readonly string[], creditedJobIds?: readonly string[]): SQL | undefined {
  const lateCharge = lateChargeIds?.length ? inArray(shipmentTable.id, [...lateChargeIds]) : sql`false`;
  const notInvoiced = sql`${shipmentTable.invoicingStatus} IS DISTINCT FROM 'Invoiced'`;
  const waiting = creditedJobIds?.length
    ? sql`((${RELEASED_STATUS} OR (${inArray(shipmentTable.id, [...creditedJobIds])} AND ${NOT_CANCELLED})) AND ${notInvoiced})`
    : sql`(${RELEASED_STATUS} AND ${notInvoiced})`;
  const toBill = sql`(${waiting} OR ${lateCharge})`;
  const predicates: Record<InvoicingFilterId, SQL> = {
    // A late-charge job is in All whatever its status, a cancelled one too (mock council S5-1 / X-2, answer R10: in
    // To bill and All, marked Cancelled - a cancellation fee or a prepayment is still open), so To bill stays a part
    // of All and the two counts agree. Wrapped whole, as To bill is: listFiltered joins it with and(), and a bare OR
    // would let a late-charge job past the company, deleted and other filters (system-21 mock council review).
    all: sql`(((${waiting} OR ${INVOICED}) AND ${NOT_CANCELLED}) OR ${lateCharge})`,
    billing: toBill,
    "not-invoiced": sql`${shipmentTable.invoicingStatus} IS DISTINCT FROM 'Invoiced' AND ${NOT_CANCELLED}`,
    invoiced: INVOICED,
    "unbilled-arrivals": UNBILLED_ARRIVAL,
  };
  return Object.hasOwn(predicates, filter) ? predicates[filter as InvoicingFilterId] : undefined;
}

/** The Invoicing lists that take in the jobs with a charge added after their invoice: the service names those only for these. */
export const INVOICING_FILTERS_WITH_LATE_CHARGES: readonly string[] = ["all", "billing"];

// The status column holds long free-text labels ("Booked For Further Transport [IMP]", …).
// The shipments UI groups them into coarse buckets; each bucket matches if the status
// contains any of these fragments.
const STATUS_BUCKETS: Record<string, string[]> = {
  active: ["active", "pending", "new"],
  "in-transit": ["transport", "shipped", "pre-alert", "loaded"],
  customs: ["customs"],
  delivered: ["billed", "billing", "delivered"],
};

/** A live shipment as the quote it names needs to know it. */
export interface NamingShipment {
  id: string;
  jobNumber: string;
  /** Read where it decides something: a revision doesn't take over an invoiced shipment. */
  invoicingStatus?: string;
}

/** What the company's live shipments say about one customer. */
export interface CustomerShipmentFactsRow {
  customerId: string;
  /** The oldest of the customer's shipments: when it was created, and which it is. */
  firstShipmentAt: Date;
  firstShipmentId: string;
  firstJobNumber: string;
  /** When the newest one was created. */
  lastShipmentAt: Date;
  shipmentCount: number;
}

// The Sales Number as it is compared: rows written before it was stored trimmed may carry
// spaces around it.
const SALES_NUMBER = sql<string>`btrim(${shipmentTable.salesNumber})`;
// ...and as a quote is found by it: without the letters of the quote's Freight Mode
// (lib/salesReference), so a shipment whose copy is from before the quote's letters changed still
// names that quote, also before the quote-renamed event has moved the copy.
const PLAIN_SALES_NUMBER = plainSalesReferenceSql(SALES_NUMBER);

// The House B/L as two are compared (lib/billOfLading): letters and digits only, upper case.
const HOUSE_BOL_KEY = sql<string>`regexp_replace(upper(${shipmentTable.houseBolNumber}), ${BILL_OF_LADING_KEY_PATTERN}, '', 'g')`;

// The columns of a ShipmentReference.
const REFERENCE_FIELDS = {
  id: shipmentTable.id,
  jobNumber: shipmentTable.jobNumber,
  freightMode: shipmentTable.freightMode,
  loadType: shipmentTable.loadType,
  salesNumber: shipmentTable.salesNumber,
  jobNumberFinal: shipmentTable.jobNumberFinal,
  invoicingStatus: shipmentTable.invoicingStatus,
  bookingNumber: shipmentTable.bookingNumber,
};

// The company's next CZ number, with the letters of the new job's Freight Mode and Load Type
// (CZAIR00000023, lib/jobNumber).
async function nextJobNumber(tx: CounterTx, companyId: string, data: NewShipmentData): Promise<string> {
  return jobNumberFor(await shipmentRefCounterRepository.allocate(tx, companyId, "CZ"), data.freightMode, data.loadType);
}

class ShipmentRepository extends TenantRepository<typeof shipmentTable> {
  constructor() {
    super(db, shipmentTable, "shipment");
  }

  /**
   * Runs `work` in one transaction that holds the shipment's write turn: what an update writes
   * (its audit entries, its containers and cargo lines, the shipment row) lands all or nothing,
   * and two writes of the same shipment take turns (the lock lasts until the transaction ends),
   * so a line list is never half replaced or stored twice. `masterJobId`: this master job is held
   * too, before the shipment (the order of masterJobRepository.turn) - for a write its other shipments allow or not.
   */
  async writeTurn<T>(shipmentId: string, companyId: string, work: (tx: Tx) => Promise<T>, masterJobId?: string): Promise<T> {
    return db.transaction(async (tx) => {
      if (masterJobId) {
        await tx
          .select({ id: masterJobTable.id })
          .from(masterJobTable)
          .where(and(eq(masterJobTable.id, masterJobId), eq(masterJobTable.companyId, companyId)))
          .for("update");
      }
      await tx.execute(shipmentWriteLock(companyId, shipmentId));
      return work(tx);
    });
  }

  /**
   * In the shipment's write turn: opens again the exceptions of these kinds that the recording of one of these dates
   * closed, once the dates are taken back (MJ30-2860). An exception is closed in the very transaction that records the
   * fact of the date, or that sets the date - its line in the history - where the fact was there before (a reading a
   * person confirmed, a day set again). They keep that transaction's time (now()), which is how they are told to belong together.
   */
  async reopenExceptionsClosedBy(tx: Tx, shipmentId: string, companyId: string, fields: readonly string[], kinds: readonly string[]): Promise<void> {
    if (!kinds.length || !fields.length) return;
    const t = shipmentTrackingEventTable;
    const h = shipmentAuditTable;
    const facts = [
      ...(await tx
        .select({ at: sql<string>`${t.createdAt}::text` })
        .from(t)
        .where(and(eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), inArray(t.effectField, [...fields]), isNull(t.deletedAt)))),
      ...(await tx
        .select({ at: sql<string>`${h.changedAt}::text` })
        .from(h)
        .where(and(eq(h.companyId, companyId), eq(h.shipmentId, shipmentId), inArray(h.field, [...fields])))),
    ];
    if (!facts.length) return;
    await tx
      .update(t)
      .set({ resolvedAt: null, resolvedById: null, updatedAt: new Date() })
      .where(and(
        eq(t.companyId, companyId),
        eq(t.shipmentId, shipmentId),
        inArray(t.kind, [...kinds]),
        isNull(t.deletedAt),
        or(...facts.map((f) => sql`${t.resolvedAt} = ${f.at}::timestamptz`)),
      ));
  }

  /**
   * In the shipment's write turn: its Sales Number becomes `next` only while it still names the quote
   * `previous` (compared without the Freight Mode letters) - a change made meanwhile stays. Whether it moved.
   */
  async moveSalesNumber(tx: Tx, id: string, companyId: string, previous: string, next: string): Promise<boolean> {
    const rows = await tx
      .update(shipmentTable)
      .set({ salesNumber: next, updatedAt: new Date() })
      .where(and(
        eq(shipmentTable.id, id),
        eq(shipmentTable.companyId, companyId),
        isNull(shipmentTable.deletedAt),
        sql`${plainSalesReferenceSql(sql`btrim(${shipmentTable.salesNumber})`)} = ${plainSalesReference(previous)}`,
      ))
      .returning({ id: shipmentTable.id });
    return rows.length > 0;
  }

  /**
   * The shipments whose Sales Reference follows a quote's rename from `from` to `to`: the company's
   * live ones that name the quote under another spelling (compared without the letters) and are not
   * marked Invoiced. Those with an open invoice stay too, which Invoicing knows (lib/openInvoices).
   */
  private followsQuoteRename(companyId: string, from: string, to: string): SQL {
    return and(
      eq(shipmentTable.companyId, companyId),
      isNull(shipmentTable.deletedAt),
      ne(shipmentTable.invoicingStatus, INVOICED_STATUS),
      sql`${plainSalesReferenceSql(shipmentTable.salesNumber)} = ${plainSalesReference(from)}`,
      ne(shipmentTable.salesNumber, to),
    )!;
  }

  /** The ids of those shipments, read without a lock: Invoicing is asked about them before any row is held. */
  async quoteRenameCandidates(companyId: string, from: string, to: string): Promise<string[]> {
    const rows = await this.db.select({ id: shipmentTable.id }).from(shipmentTable).where(this.followsQuoteRename(companyId, from, to));
    return rows.map((r) => r.id);
  }

  /**
   * A quote's reference took the letters of its Freight Mode (quote-renamed): of `ids`, every shipment
   * that still follows it names it as `to`, each with a line in its history for its Sales Reference,
   * old → new, as `userId`, in one transaction. The rows are read locked and only those that still
   * differ are rewritten, so the same event delivered again - at the same time too - finds nothing
   * left and writes no second line. The job numbers rewritten.
   */
  async followQuoteRename(companyId: string, from: string, to: string, userId: string, ids: readonly string[]): Promise<string[]> {
    return againOnDeadlock(() => this.db.transaction(async (tx) => {
      const naming = await tx
        .select({ id: shipmentTable.id, jobNumber: shipmentTable.jobNumber, salesNumber: shipmentTable.salesNumber })
        .from(shipmentTable)
        .where(and(this.followsQuoteRename(companyId, from, to), inArray(shipmentTable.id, [...ids])))
        // The one order of the locks (./rowLocks).
        .orderBy(asc(shipmentTable.id))
        .for("update");
      if (!naming.length) return [];
      await tx
        .update(shipmentTable)
        .set({ salesNumber: to })
        .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, naming.map((s) => s.id))));
      await tx.insert(shipmentAuditTable).values(
        naming.map((s) => ({ companyId, shipmentId: s.id, userId, field: "salesNumber", oldValue: s.salesNumber, newValue: to })),
      );
      return naming.map((s) => s.jobNumber);
    }));
  }

  /** The base update - inside a write turn when `tx` is given. */
  override async updateForCompany(id: string, companyId: string, data: Partial<NewShipmentRecord>, tx?: Tx): Promise<ShipmentRecord | null> {
    if (!tx) return super.updateForCompany(id, companyId, data);
    const [row] = await tx
      .update(shipmentTable)
      .set({ ...data, updatedAt: new Date() })
      .where(and(eq(shipmentTable.id, id), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .returning();
    return row ?? null;
  }

  // The live shipments of the company whose Sales Number is `reference`, the oldest first - the
  // order a quote takes its link by - read under a lock on that reference, which `tx` holds
  // until it ends: whoever acts on the list does so alone. A statement sees what was committed
  // before it began, so the read sees everything whoever held the lock before has written.
  private async lockLiveBySalesNumber(tx: Pick<typeof this.db, "execute" | "select">, companyId: string, reference: string): Promise<NamingShipment[]> {
    // One lock for the quote, whichever letters the reference is written with.
    const plain = plainSalesReference(reference);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`shipment-from-quote:${companyId}:${plain}`}))`);
    return tx
      .select({ id: shipmentTable.id, jobNumber: shipmentTable.jobNumber })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), sql`${PLAIN_SALES_NUMBER} = ${plain}`))
      .orderBy(asc(shipmentTable.createdAt), asc(shipmentTable.id));
  }

  /** The live shipments of the company whose Sales Number is `reference` (whatever its letters), the oldest first (no lock). */
  async liveBySalesNumber(companyId: string, reference: string): Promise<NamingShipment[]> {
    return this.db
      .select({ id: shipmentTable.id, jobNumber: shipmentTable.jobNumber, invoicingStatus: shipmentTable.invoicingStatus })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), sql`${PLAIN_SALES_NUMBER} = ${plainSalesReference(reference)}`))
      .orderBy(asc(shipmentTable.createdAt), asc(shipmentTable.id));
  }

  /**
   * The live shipments of the company whose Sales Number is one of `references` (compared without
   * the letters of a quote's Freight Mode), with their Sales Number as stored and the shipment's
   * status, the oldest first.
   */
  async liveBySalesNumbers(companyId: string, references: string[]): Promise<(NamingShipment & { reference: string; status: string })[]> {
    if (!references.length) return [];
    return this.db
      .select({ id: shipmentTable.id, jobNumber: shipmentTable.jobNumber, reference: SALES_NUMBER, status: shipmentTable.status })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), inArray(PLAIN_SALES_NUMBER, references.map(plainSalesReference))))
      .orderBy(asc(shipmentTable.createdAt), asc(shipmentTable.id));
  }

  /**
   * The quote references (Sales Number) of the live shipments whose job number contains `text`,
   * case and diacritics aside, each once - at most `limit`. For the Quotes list's "Shipment (job no.)"
   * filter, which finds a quote by any of its shipments.
   */
  async salesNumbersByJobNumber(companyId: string, text: string, limit: number): Promise<string[]> {
    const folded = foldDiacritics(text.trim());
    if (!folded) return [];
    const rows = await this.db
      .selectDistinct({ reference: SALES_NUMBER })
      .from(shipmentTable)
      .where(
        and(
          eq(shipmentTable.companyId, companyId),
          isNull(shipmentTable.deletedAt),
          sql`${SALES_NUMBER} <> ''`,
          sql`${foldSql(sql`coalesce(${shipmentTable.jobNumber}, '')`)} LIKE ${`%${escapeLike(folded)}%`}`,
        ),
      )
      .limit(limit);
    return rows.map((r) => r.reference);
  }

  /** Every company that has shipments, deleted ones included (a deleted shipment can leave a quote to unlink). */
  async companyIds(): Promise<string[]> {
    const rows = await this.db.selectDistinct({ companyId: shipmentTable.companyId }).from(shipmentTable);
    return rows.map((r) => r.companyId);
  }

  /**
   * Every live shipment of the company whose Sales Number has the format of a sales quote
   * reference - `pattern`, a regular expression - with that reference, the oldest first.
   */
  async salesReferenceShipments(companyId: string, pattern: string): Promise<(NamingShipment & { reference: string })[]> {
    return this.db
      .select({ id: shipmentTable.id, jobNumber: shipmentTable.jobNumber, reference: SALES_NUMBER })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), sql`${SALES_NUMBER} ~ ${pattern}`))
      .orderBy(asc(shipmentTable.createdAt), asc(shipmentTable.id));
  }

  /**
   * Reads the live shipments that name `reference` and hands them to `tell`, under the lock on
   * the reference and until `tell` is done. Two such reports about one quote can therefore not
   * overtake each other: the one that runs later has read the newer list.
   */
  async withLiveBySalesNumber<T>(companyId: string, reference: string, tell: (shipments: NamingShipment[]) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => tell(await this.lockLiveBySalesNumber(tx, companyId, reference)));
  }

  /**
   * Inserts the shipment made from a quote (its Sales Number is the quote's reference) - unless a live shipment already names that quote and
   * a second one is not allowed: then nothing is inserted and that shipment (the oldest) is
   * returned. Check and insert are one transaction under an advisory lock on the reference, so
   * of two requests at the same moment the second finds the shipment of the first.
   */
  async createFromQuote(
    companyId: string,
    reference: string,
    data: NewShipmentData,
    allowSecond: boolean,
  ): Promise<{ created: ShipmentRecord } | { existing: NamingShipment }> {
    return this.db.transaction(async (tx) => {
      const [existing] = await this.lockLiveBySalesNumber(tx, companyId, reference);
      if (existing && !allowSecond) return { existing };
      const jobNumber = await nextJobNumber(tx, companyId, data);
      const [created] = await tx
        .insert(shipmentTable)
        .values({ ...data, jobNumber, companyId, salesNumber: reference, createdFromQuote: true })
        .returning();
      return { created: created! };
    });
  }

  /**
   * Soft-deletes a live shipment and writes the shipment-deleted event it owes in the same
   * transaction: both commit, or neither (services/shipmentEvents publishes it after the commit).
   * In `tx` when given - the shipment's write turn, so the delete takes its turn with whatever
   * else writes the shipment - else in a transaction of its own. False when the shipment was not
   * live any more.
   */
  async softDeleteWithEvent(id: string, companyId: string, actor: { userId: string; role: string }, tx?: Tx): Promise<boolean> {
    if (!tx) return db.transaction((own) => this.softDeleteWithEvent(id, companyId, actor, own));
    const now = new Date();
    const [row] = await tx
      .update(shipmentTable)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(shipmentTable.id, id), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .returning({ id: shipmentTable.id });
    if (!row) return false;
    await tx.insert(shipmentEventOutboxTable).values({
      createdAt: sql`clock_timestamp()`,
      companyId,
      shipmentId: id,
      event: { shipmentId: id, companyId },
      actingUserId: actor.userId,
      actingRole: actor.role,
    });
    return true;
  }

  /**
   * Inserts a shipment under the company's next CZ job number. The number is taken in the
   * same transaction as the insert, so two creates at the same moment never get the same one.
   * `alongside` writes what comes with the new shipment (its containers and cargo lines) in that
   * transaction too, handed the row just inserted: the shipment is stored with them or not at all,
   * so a failure there leaves no shipment behind for a retry to duplicate. Nobody else can see the
   * row before the commit, so no write turn is needed for it. `first` runs before the number is taken,
   * for what the new shipment has to wait for (its master job): the number's counter is held to the end
   * of the transaction, so a wait after it would have every create of the company wait too.
   */
  async createWithJobNumber(
    companyId: string,
    data: NewShipmentData,
    alongside?: (tx: Tx, created: ShipmentRecord) => Promise<void>,
    first?: (tx: Tx) => Promise<void>,
  ): Promise<ShipmentRecord> {
    return db.transaction(async (tx) => {
      await first?.(tx);
      const jobNumber = await nextJobNumber(tx, companyId, data);
      const [created] = await tx.insert(shipmentTable).values({ ...data, jobNumber, companyId }).returning();
      if (alongside) await alongside(tx, created!);
      return created!;
    });
  }

  /**
   * Inserts the shipment a document reading makes for one House B/L - unless a live shipment of the
   * company already has that House B/L (compared by billOfLadingKey): then nothing is inserted and
   * that shipment (the oldest) is returned. Check and insert are one transaction under an advisory
   * lock on the B/L, so of two creates at the same moment (a reading sent twice) the second finds
   * the shipment of the first. `alongside` and `first` as in createWithJobNumber.
   */
  async createForHouseBol(
    companyId: string,
    houseBol: string,
    data: NewShipmentData,
    alongside?: (tx: Tx, created: ShipmentRecord) => Promise<void>,
    first?: (tx: Tx) => Promise<void>,
  ): Promise<{ created: ShipmentRecord } | { existing: NamingShipment }> {
    const key = billOfLadingKey(houseBol);
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`shipment-house-bol:${companyId}:${key}`}))`);
      const [existing] = await tx
        .select({ id: shipmentTable.id, jobNumber: shipmentTable.jobNumber })
        .from(shipmentTable)
        .where(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), sql`${HOUSE_BOL_KEY} = ${key}`))
        .orderBy(asc(shipmentTable.createdAt), asc(shipmentTable.id));
      if (existing) return { existing };
      await first?.(tx);
      const jobNumber = await nextJobNumber(tx, companyId, data);
      const [created] = await tx.insert(shipmentTable).values({ ...data, jobNumber, companyId }).returning();
      if (alongside) await alongside(tx, created!);
      return { created: created! };
    });
  }

  /**
   * Booked Dimensions of a shipment that has none stored yet (null): written once, never over lines set
   * meanwhile, and without touching updatedAt - nobody changed the shipment.
   */
  async setBookedDimensionsOnce(id: string, companyId: string, lines: CargoDimensionLine[]): Promise<void> {
    await this.db
      .update(shipmentTable)
      .set({ bookedDimensions: lines })
      .where(and(eq(shipmentTable.id, id), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.bookedDimensions)));
  }

  /** Why it was not put on the sailing its quote named; without touching updatedAt - nobody changed the shipment. */
  async setQuotedSailingNote(id: string, companyId: string, note: string): Promise<void> {
    await this.db.update(shipmentTable).set({ quotedSailingNote: note }).where(and(eq(shipmentTable.id, id), eq(shipmentTable.companyId, companyId)));
  }

  /**
   * The company's live shipments whose House B/L is one of `houseBols` (by billOfLadingKey), with that key and
   * their status (a cancelled one is offered last, services/readingMatch), the oldest first.
   */
  async liveByHouseBols(companyId: string, houseBols: string[]): Promise<(NamingShipment & { key: string; status: string })[]> {
    const keys = [...new Set(houseBols.map(billOfLadingKey).filter(Boolean))];
    if (!keys.length) return [];
    return this.db
      .select({ id: shipmentTable.id, jobNumber: shipmentTable.jobNumber, key: HOUSE_BOL_KEY, status: shipmentTable.status })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), inArray(HOUSE_BOL_KEY, keys)))
      .orderBy(asc(shipmentTable.createdAt), asc(shipmentTable.id));
  }

  /** The company's shipments among `ids` by their numbers, deleted ones too: what a refusal names one by. */
  async jobNumbersEvenDeleted(ids: readonly string[], companyId: string): Promise<{ id: string; jobNumber: string }[]> {
    if (!ids.length) return [];
    return this.db
      .select({ id: shipmentTable.id, jobNumber: shipmentTable.jobNumber })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, [...ids])));
  }

  /** In the shipment's write turn: its House B/L figures become `value`. */
  async setHouseBlFiguresInTurn(tx: Tx, id: string, companyId: string, value: string): Promise<void> {
    await tx
      .update(shipmentTable)
      .set({ houseBlFigures: value, updatedAt: new Date() })
      .where(and(eq(shipmentTable.id, id), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)));
  }

  /** A live shipment as it is inside its write turn: what every write before the turn was taken left. Null when there is none. */
  async getInTurn(tx: Tx, id: string, companyId: string): Promise<ShipmentRecord | null> {
    const [row] = await tx
      .select()
      .from(shipmentTable)
      .where(and(eq(shipmentTable.id, id), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)));
    return row ?? null;
  }

  /**
   * What the company's live shipments say about each customer they are for: the first one - the
   * oldest, by creation and then by id, as wherever shipments are put in order - when the newest
   * was created, and how many there are. Shipments without a customer record can place no
   * customer and are only counted. A cancelled shipment is no order (mock test SA30-3671): it is
   * left out of all of it, so a customer whose only shipment was cancelled is not Won by it.
   */
  async customerFacts(companyId: string): Promise<{ customers: CustomerShipmentFactsRow[]; shipmentsWithoutCustomer: number }> {
    const live = and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), NOT_CANCELLED);
    const [customers, [{ value }]] = await Promise.all([
      this.db
        // One row per customer: the first in the order below, its oldest shipment. The window
        // functions have seen all of the customer's rows before the others are dropped.
        .selectDistinctOn([shipmentTable.customerId], {
          customerId: shipmentTable.customerId,
          firstShipmentAt: shipmentTable.createdAt,
          firstShipmentId: shipmentTable.id,
          firstJobNumber: shipmentTable.jobNumber,
          lastShipmentAt: sql`max(${shipmentTable.createdAt}) over (partition by ${shipmentTable.customerId})`.mapWith(shipmentTable.createdAt),
          shipmentCount: sql`count(*) over (partition by ${shipmentTable.customerId})`.mapWith(Number),
        })
        .from(shipmentTable)
        .where(and(live, isNotNull(shipmentTable.customerId)))
        .orderBy(asc(shipmentTable.customerId), asc(shipmentTable.createdAt), asc(shipmentTable.id)),
      this.db
        .select({ value: count() })
        .from(shipmentTable)
        .where(and(live, isNull(shipmentTable.customerId))),
    ]);
    return {
      // The query keeps only shipments with a customer, so customerId is set on every row.
      customers: customers.flatMap((c): CustomerShipmentFactsRow[] => (c.customerId ? [{ ...c, customerId: c.customerId }] : [])),
      shipmentsWithoutCustomer: Number(value),
    };
  }

  /** How these live jobs travel and when they arrived: what a cargo claim's deadlines are worked out from (lib/claimTimeLimits). */
  async claimJobsByIds(companyId: string, ids: string[]) {
    if (!ids.length) return [];
    return this.db
      .select({
        id: shipmentTable.id,
        tradeDirection: shipmentTable.tradeDirection,
        freightMode: shipmentTable.freightMode,
        department: shipmentTable.department,
        actualDeliveryDate: shipmentTable.actualDeliveryDate,
        actualArrival: shipmentTable.actualArrival,
      })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, ids), isNull(shipmentTable.deletedAt)));
  }

  /**
   * A few fields of the company's live shipments among `ids` (Trucking's view of its jobs, who
   * Accounts Payable asks about a supplier invoice, and the job of a warehouse record the main
   * search finds).
   */
  async basicsByIds(companyId: string, ids: string[]) {
    if (!ids.length) return [];
    return this.db
      .select({
        id: shipmentTable.id,
        jobNumber: shipmentTable.jobNumber,
        customerId: shipmentTable.customerId,
        customer: shipmentTable.customer,
        status: shipmentTable.status,
        tradeDirection: shipmentTable.tradeDirection,
        freightMode: shipmentTable.freightMode,
        pickupDate: shipmentTable.pickupDate,
        plannedDeliveryDate: shipmentTable.plannedDeliveryDate,
        department: shipmentTable.department,
        personInCharge: shipmentTable.personInCharge,
        holidayCover: shipmentTable.holidayCover,
        invoicingStatus: shipmentTable.invoicingStatus,
        warehouseReceivedDate: shipmentTable.warehouseReceivedDate,
        warehouseReleasedDate: shipmentTable.warehouseReleasedDate,
      })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, ids), isNull(shipmentTable.deletedAt)));
  }

  /**
   * The job numbers of the company's shipments among `ids`, deleted ones too: the audit line of
   * Shipments → Managers lists what happened on a job that is gone by now as well.
   */
  async jobNumbersByIds(companyId: string, ids: readonly string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await this.db
      .select({ id: shipmentTable.id, jobNumber: shipmentTable.jobNumber })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, [...ids])));
    return new Map(rows.map((r) => [r.id, r.jobNumber]));
  }

  async findByJobNumber(jobNumber: string, companyId: string) {
    return this.getByColumnForCompany(shipmentTable.jobNumber, jobNumber, companyId);
  }

  /** Of the given ids, those of live shipments of this customer in this company. */
  async idsOfCustomer(companyId: string, customerId: string, ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    const rows = await this.db
      .select({ id: shipmentTable.id })
      .from(shipmentTable)
      .where(
        and(
          eq(shipmentTable.companyId, companyId),
          eq(shipmentTable.customerId, customerId),
          isNull(shipmentTable.deletedAt),
          inArray(shipmentTable.id, ids),
        ),
      );
    return rows.map((r) => r.id);
  }

  /**
   * The jobs due at the warehouse: not received, not released, not cancelled, and either ETA Warehouse/HUB less than
   * 7 days away or passed (on the Prague business day), or booked on an export sailing that has not left and whose cut-off
   * is within 7 days or passed (Council Outlay 19, W2) - not one marked In hub, Loaded or Short-shipped there. With that
   * sailing, and the earlier of the two days first (a total order, so pages of it do not overlap).
   */
  async dueInForCompany(companyId: string, limit: number, offset = 0): Promise<DueInRow[]> {
    const sailing = { vessel: coLoadingSailingTable.vessel, voyage: coLoadingSailingTable.voyage, hub: coLoadingSailingTable.hub, cutoffDate: coLoadingSailingTable.cutoffDate, cutoffTime: coLoadingSailingTable.cutoffTime };
    const byCutoff = sql`(${coLoadingSailingTable.cutoffDate} <= ${TODAY} + 7 AND ${coLoadingSailingShipmentTable.loadState} = 'booked')`;
    // At most one live link a shipment (co_loading_sailing_shipment_one_sailing), so no job is listed twice.
    return this.db
      .select({ shipment: shipmentTable, sailing })
      .from(shipmentTable)
      .leftJoin(coLoadingSailingShipmentTable, and(eq(coLoadingSailingShipmentTable.shipmentId, shipmentTable.id), eq(coLoadingSailingShipmentTable.companyId, companyId), isNull(coLoadingSailingShipmentTable.deletedAt)))
      .leftJoin(
        coLoadingSailingTable,
        and(
          eq(coLoadingSailingTable.id, coLoadingSailingShipmentTable.sailingId),
          eq(coLoadingSailingTable.companyId, companyId),
          isNull(coLoadingSailingTable.deletedAt),
          inArray(coLoadingSailingTable.stage, ["open", "closed"]),
          inArray(
            coLoadingSailingTable.serviceId,
            this.db.select({ id: coLoadingServiceTable.id }).from(coLoadingServiceTable).where(and(eq(coLoadingServiceTable.companyId, companyId), isNull(coLoadingServiceTable.deletedAt), eq(coLoadingServiceTable.direction, "export"))),
          ),
        ),
      )
      .where(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), WAREHOUSE_PREDICATES.stillOut, or(WAREHOUSE_PREDICATES.etaNear, byCutoff)))
      .orderBy(sql`LEAST(CASE WHEN ${WAREHOUSE_PREDICATES.etaNear} THEN ${shipmentTable.etaWarehouse} END, CASE WHEN ${byCutoff} THEN ${coLoadingSailingTable.cutoffDate} END)`, asc(shipmentTable.jobNumber), asc(shipmentTable.id))
      .limit(limit)
      .offset(offset);
  }

  /**
   * The customer's open jobs (Accounts Receivable's work not yet invoiced): live, not Cancelled, newest first, at
   * most `limit` - the caller asks one more than it shows, to tell it was capped.
   */
  async openJobIdsOfCustomer(companyId: string, customerId: string, limit: number): Promise<string[]> {
    const rows = await this.db
      .select({ id: shipmentTable.id })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), eq(shipmentTable.customerId, customerId), isNull(shipmentTable.deletedAt), NOT_CANCELLED))
      .orderBy(desc(shipmentTable.createdAt), desc(shipmentTable.id))
      .limit(limit);
    return rows.map((r) => r.id);
  }

  /**
   * Every live job of the company linked to a customer, not Cancelled, with the dates that choose its ČNB rates: one
   * statement for the whole Customer Database list, whose Revenue, Profit and Margin are worked out from them.
   */
  async customerJobs(companyId: string): Promise<CustomerJob[]> {
    const rows = await this.db
      .select({
        shipmentId: shipmentTable.id,
        customerId: shipmentTable.customerId,
        tradeDirection: shipmentTable.tradeDirection,
        estimatedArrival: shipmentTable.estimatedArrival,
        estimatedDeparture: shipmentTable.estimatedDeparture,
        actualArrival: shipmentTable.actualArrival,
        actualDeparture: shipmentTable.actualDeparture,
        // What a Domestic or Road Department job's rates go by.
        department: shipmentTable.department,
        plannedDeliveryDate: shipmentTable.plannedDeliveryDate,
        actualDeliveryDate: shipmentTable.actualDeliveryDate,
      })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), isNotNull(shipmentTable.customerId), isNull(shipmentTable.deletedAt), NOT_CANCELLED));
    return rows.map((r) => ({ ...r, customerId: r.customerId! }));
  }

  /** Of these ids, the company's live jobs with the dates that choose their ČNB rates and their Sales Person. */
  async jobDates(companyId: string, ids: string[]): Promise<JobDates[]> {
    if (!ids.length) return [];
    return this.db
      .select({
        shipmentId: shipmentTable.id,
        salesPerson: shipmentTable.salesPerson,
        tradeDirection: shipmentTable.tradeDirection,
        estimatedArrival: shipmentTable.estimatedArrival,
        estimatedDeparture: shipmentTable.estimatedDeparture,
        actualArrival: shipmentTable.actualArrival,
        actualDeparture: shipmentTable.actualDeparture,
        department: shipmentTable.department,
        plannedDeliveryDate: shipmentTable.plannedDeliveryDate,
        actualDeliveryDate: shipmentTable.actualDeliveryDate,
      })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, ids), isNull(shipmentTable.deletedAt)));
  }

  /** How many live shipments of the company are for the customer (the Customer Database asks before a delete). */
  async countOfCustomer(companyId: string, customerId: string): Promise<number> {
    const [{ value }] = await this.db
      .select({ value: count() })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), eq(shipmentTable.customerId, customerId), isNull(shipmentTable.deletedAt)));
    return Number(value);
  }

  /**
   * How many live shipments of the company name it as Shipper, Consignee, Agent or Principal Party by its record, and as
   * which of them (the Customer Database asks before a delete). A name only typed is no link.
   */
  async partyUseOf(companyId: string, customerId: string) {
    const t = shipmentTable;
    const named = (column: PgColumn) => sql<boolean>`COALESCE(bool_or(${eq(column, customerId)}), false)`;
    const [{ value, ...roles }] = await this.db
      .select({ value: count(), shipper: named(t.shipperId), consignee: named(t.consigneeId), agent: named(t.agentId), principalParty: named(t.principalPartyId) })
      .from(t)
      .where(
        and(
          eq(t.companyId, companyId),
          or(eq(t.shipperId, customerId), eq(t.consigneeId, customerId), eq(t.agentId, customerId), eq(t.principalPartyId, customerId)),
          isNull(t.deletedAt),
        ),
      );
    return { count: Number(value), ...roles };
  }

  async findByCustomerId(customerId: string, companyId: string) {
    return this.db
      .select()
      .from(shipmentTable)
      .where(and(
        eq(shipmentTable.companyId, companyId),
        eq(shipmentTable.customerId, customerId),
        isNull(shipmentTable.deletedAt),
      ));
  }

  // Customer rollups as a single SQL aggregate — selling/buying are numeric, so Postgres
  // sums them exactly instead of loading every shipment row into JS. The Customer Database list shows the count and
  // the last activity of these; its money comes from the jobs' Costs (customerJobs above).
  async customerRollups(customerId: string, companyId: string) {
    const [row] = await this.db
      .select({
        totalRevenue: sql<string>`COALESCE(SUM(${shipmentTable.selling}), 0)`,
        totalProfit: sql<string>`COALESCE(SUM(${shipmentTable.selling} - ${shipmentTable.buying}), 0)`,
        totalShipments: count(),
        // A job without an ETA counts on the Prague day it was made, as Profitability files it - not the UTC day (CDB S-10).
        lastActivityDate: sql<string | null>`MAX(COALESCE(${shipmentTable.estimatedArrival}::text, (${shipmentTable.createdAt} AT TIME ZONE 'Europe/Prague')::date::text))`,
      })
      .from(shipmentTable)
      .where(and(
        eq(shipmentTable.companyId, companyId),
        eq(shipmentTable.customerId, customerId),
        isNull(shipmentTable.deletedAt),
        NOT_CANCELLED,
      ));
    return {
      totalRevenue: Number(row?.totalRevenue ?? 0),
      totalProfit: Number(row?.totalProfit ?? 0),
      totalShipments: Number(row?.totalShipments ?? 0),
      lastActivityDate: row?.lastActivityDate ?? "",
    };
  }

  /** In `tx` when given: as the shipments on it are under its lock (masterJobRepository.turn). */
  async findByMasterJobId(masterJobId: string, companyId: string, tx?: Tx) {
    return (tx ?? this.db)
      .select()
      .from(shipmentTable)
      .where(and(
        eq(shipmentTable.companyId, companyId),
        eq(shipmentTable.masterJobId, masterJobId),
        isNull(shipmentTable.deletedAt),
      ));
  }

  // Server-side filtered + paginated list, always scoped to the company.
  async listFiltered(companyId: string, f: ShipmentListFilters) {
    const clauses = [eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)];
    if (f.customerId) clauses.push(eq(shipmentTable.customerId, f.customerId));
    if (f.masterJobMcz) {
      clauses.push(
        inArray(
          shipmentTable.masterJobId,
          this.db
            .select({ id: masterJobTable.id })
            .from(masterJobTable)
            .where(and(eq(masterJobTable.companyId, companyId), inArray(masterJobTable.mczNumber, masterJobNumberForms(f.masterJobMcz)), isNull(masterJobTable.deletedAt))),
        ),
      );
    }
    // NULL is on none: "is distinct" counts it in.
    if (f.notOnMasterJob && isUuid(f.notOnMasterJob)) clauses.push(sql`${shipmentTable.masterJobId} IS DISTINCT FROM ${f.notOnMasterJob}`);
    if (f.status) clauses.push(eq(shipmentTable.status, f.status));
    if (f.statusBucket && f.statusBucket !== "all") {
      const fragments = STATUS_BUCKETS[f.statusBucket];
      if (fragments) {
        const bucketMatch = or(...fragments.map((frag) => ilike(shipmentTable.status, `%${frag}%`)));
        if (bucketMatch) clauses.push(bucketMatch);
      }
    }
    if (f.tile === ATTENTION_TILE) {
      clauses.push(attentionMatch(f.attentionIds));
    } else if (f.tile && f.tile !== "all") {
      const predicate = tilePredicate(f.tile);
      if (predicate) clauses.push(predicate);
    }
    const handledBy = handledByMatch(f.handledBy);
    if (handledBy) clauses.push(handledBy);
    const jobsOf = jobsOfMatch(f.jobsOf);
    if (jobsOf) clauses.push(jobsOf);
    const mode = modeMatch(f.mode);
    if (mode) clauses.push(mode);
    const tradeDirection = directionMatch(f.direction);
    if (tradeDirection) clauses.push(tradeDirection);
    const serviceName = serviceNameMatch(f.serviceName);
    if (serviceName) clauses.push(serviceName);
    const onSailing = sailingMatch(f.sailing);
    if (onSailing) clauses.push(onSailing);
    const boxKind = boxKindMatch(f.boxMode, f.boxDirection);
    if (boxKind) clauses.push(boxKind);
    if (f.customs) {
      const predicate = CUSTOMS_PREDICATES[f.customs as CustomsFilterId];
      if (predicate) clauses.push(predicate);
    }
    if (f.invoicing) {
      const predicate = invoicingPredicate(f.invoicing, f.lateChargeIds, f.creditedJobIds);
      if (predicate) clauses.push(predicate);
    }
    // Every word typed, anywhere in these columns, without regard to diacritics or case.
    const search = f.search ?? "";
    const match = search ? orFoundIds(searchMatch(companyId, search, f.searchColumns, f.searchPeopleNames), f.foundIds) : undefined;
    const where = and(...clauses, match);
    const direction = f.sortDirection === "asc" ? asc : desc;
    const likely = f.likelyFor ? [likelyRank(f.likelyFor)] : [];
    if (match) {
      const order = [closestFirst(search), ...likely, direction(shipmentTable.createdAt), direction(shipmentTable.id)];
      const { ids, total } = await this.searchPage(where, order, f.limit, f.offset);
      const rows = ids.length ? await this.db.select().from(shipmentTable).where(this.stillLive(companyId, ids)).orderBy(...order) : [];
      return { data: rows, total };
    }

    const [rows, [{ value: total }]] = await Promise.all([
      this.db.select().from(shipmentTable).where(where).orderBy(...likely, direction(shipmentTable.createdAt), direction(shipmentTable.id)).limit(f.limit).offset(f.offset),
      this.db.select({ value: count() }).from(shipmentTable).where(where),
    ]);
    return { data: rows, total: Number(total) };
  }

  /**
   * The main search (the top bar): the company's live shipments the Shipments search finds by
   * these words (searchMatch over SEARCHED_TEXT), the closest (closestFirst) and newest `limit` of them and how many in all.
   * `foundIds`: the jobs another service found by it (their customs invoice's number). The same company
   * and deleted rules as listFiltered, which the Shipments list reads.
   */
  async searchMain(companyId: string, search: string, limit: number, foundIds?: readonly string[]) {
    const match = orFoundIds(searchMatch(companyId, search), foundIds);
    if (!match) return { rows: [], total: 0 };
    const order = [closestFirst(search), desc(shipmentTable.createdAt), desc(shipmentTable.id)];
    const { ids, total } = await this.searchPage(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), match), order, limit, 0);
    if (!ids.length) return { rows: [], total };
    const rows = await this.db
      .select({
        id: shipmentTable.id,
        jobNumber: shipmentTable.jobNumber,
        customer: shipmentTable.customer,
        customerId: shipmentTable.customerId,
        pol: shipmentTable.pol,
        pod: shipmentTable.pod,
        status: shipmentTable.status,
        tradeDirection: shipmentTable.tradeDirection,
        freightMode: shipmentTable.freightMode,
        // With the direction and the mode, how the job travels (lib/jobPorts): not in the answer.
        department: shipmentTable.department,
        etd: shipmentTable.estimatedDeparture,
        eta: shipmentTable.estimatedArrival,
      })
      .from(shipmentTable)
      .where(this.stillLive(companyId, ids))
      .orderBy(...order);
    return { rows, total };
  }

  /**
   * One page of a search and how many jobs it finds in all, in one statement: the search reads the company's
   * rows, so it is not run a second time for the count (but for a page past the last one, which has no row to say it).
   *
   * Without JIT, for this transaction only: the planner cannot tell how few jobs a search finds, so on a large
   * company it compiles the statement first, which takes longer than running it.
   */
  private async searchPage(where: SQL | undefined, order: SQL[], limit: number, offset: number): Promise<{ ids: string[]; total: number }> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('jit', 'off', true)`);
      const page = await tx
        .select({ id: shipmentTable.id, total: sql<number>`count(*) OVER ()` })
        .from(shipmentTable)
        .where(where)
        .orderBy(...order)
        .limit(limit)
        .offset(offset);
      if (page.length || !offset) return { ids: page.map((row) => row.id), total: Number(page[0]?.total ?? 0) };
      const [{ value: total }] = await tx.select({ value: count() }).from(shipmentTable).where(where);
      return { ids: [], total: Number(total) };
    });
  }

  private stillLive(companyId: string, ids: string[]): SQL | undefined {
    return and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), inArray(shipmentTable.id, ids));
  }

  /**
   * Counts for the Shipments overview tiles, computed in SQL over the whole
   * company dataset (not just the current page).
   *
   * "Needs Attention" is not counted here: the service counts the jobs the deadline rules name
   * (lib/needsAttention) - the same rows the URGENT card lists and the tile opens.
   */
  async tileCounts(companyId: string) {
    const base = and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt));

    const [row] = await this.db
      .select({
        active: sql<number>`COUNT(*) FILTER (WHERE ${TILE_PREDICATES.active})`,
        etaMoved: sql<number>`COUNT(*) FILTER (WHERE ${TILE_PREDICATES.etamoved})`,
        importCount: sql<number>`COUNT(*) FILTER (WHERE ${TILE_PREDICATES.import})`,
        exportCount: sql<number>`COUNT(*) FILTER (WHERE ${TILE_PREDICATES.export})`,
        week: sql<number>`COUNT(*) FILTER (WHERE ${TILE_PREDICATES.week})`,
        nextWeek: sql<number>`COUNT(*) FILTER (WHERE ${TILE_PREDICATES.nextweek})`,
      })
      .from(shipmentTable)
      .where(base);

    return {
      active: Number(row?.active ?? 0),
      etaMoved: Number(row?.etaMoved ?? 0),
      import: Number(row?.importCount ?? 0),
      export: Number(row?.exportCount ?? 0),
      week: Number(row?.week ?? 0),
      nextWeek: Number(row?.nextWeek ?? 0),
    };
  }

  /**
   * The company's active jobs Needs Attention may list, the newest first, as lib/needsAttention
   * reads them. The rules are there; this only keeps them from reading every job, and must find
   * every job they could name (`range` is lib/needsAttention candidateRange):
   *
   *   a plain date (cargo ready, pick-up, ETD, ETA, ETA warehouse, planned delivery) from today
   *   to the end of the ATTENTION window; or, on a job that has not left (no ATD, ATA or actual
   *   delivery), a cut-off date in that span, or one that passed - while the ETD is not before
   *   `etdSince`, or, with no ETD, while the cut-off's own date is not before `passedSince`.
   *
   * A cut-off's status is not asked: whether its work is done is the rule's to say, and so is how
   * the job travels (a missed cut-off of an air job goes a day sooner). AMS and ISF with no
   * deadline typed are due 4 working days before the ETD (lib/managersCockpit filedBeforeDeparture):
   * ahead or passed, the ETD itself says so - from `etdSince` to `filedEtdUntil`.
   */
  async needsAttentionCandidates(companyId: string, range: { from: string; until: string; passedSince: string; etdSince: string; filedEtdUntil: string }, limit: number) {
    const from = sql`${range.from}::date`;
    const until = sql`${range.until}::date`;
    const anyOf = (conditions: SQL[]) => sql`(${sql.join(conditions, sql` OR `)})`;
    const plainDates = [
      shipmentTable.cargoReadinessDate,
      shipmentTable.pickupDate,
      shipmentTable.estimatedDeparture,
      shipmentTable.estimatedArrival,
      shipmentTable.etaWarehouse,
      shipmentTable.plannedDeliveryDate,
    ];
    const typedCutoffs = [shipmentTable.closingDate, shipmentTable.vgmClosing, shipmentTable.siClosing, shipmentTable.amsDeadline, shipmentTable.isfDeadline];
    const notLeft = sql`${shipmentTable.actualDeparture} IS NULL AND ${shipmentTable.actualArrival} IS NULL AND ${shipmentTable.actualDeliveryDate} IS NULL`;
    const dateAhead = anyOf(plainDates.map((date) => sql`${date} BETWEEN ${from} AND ${until}`));
    const cutoffAhead = anyOf(typedCutoffs.map((date) => sql`${date} BETWEEN ${from} AND ${until}`));
    // Passed, on a job whose ETD "ETD passed, no ATD" may not have taken over yet: any of them.
    const passedBeforeEtd = sql`(${shipmentTable.estimatedDeparture} >= ${range.etdSince}::date AND ${anyOf(typedCutoffs.map((date) => sql`${date} < ${from}`))})`;
    const filingDue = sql`${shipmentTable.estimatedDeparture} BETWEEN ${range.etdSince}::date AND ${range.filedEtdUntil}::date`;
    // Passed, with no ETD: only lately.
    const passedLately = sql`(${shipmentTable.estimatedDeparture} IS NULL AND ${anyOf(typedCutoffs.map((date) => sql`(${date} >= ${range.passedSince}::date AND ${date} < ${from})`))})`;

    return this.db
      .select({
        id: shipmentTable.id,
        jobNumber: shipmentTable.jobNumber,
        customerId: shipmentTable.customerId,
        customer: shipmentTable.customer,
        tradeDirection: shipmentTable.tradeDirection,
        // With the Trade Direction, how the job travels: how long the shared cut-off rule keeps a missed one after the ETD.
        freightMode: shipmentTable.freightMode,
        department: shipmentTable.department,
        status: shipmentTable.status,
        masterJobId: shipmentTable.masterJobId,
        cargoReadinessDate: shipmentTable.cargoReadinessDate,
        pickupDate: shipmentTable.pickupDate,
        estimatedDeparture: shipmentTable.estimatedDeparture,
        actualDeparture: shipmentTable.actualDeparture,
        estimatedArrival: shipmentTable.estimatedArrival,
        // With the ATD, what the shared cut-off rule reads "the job has left" from (lib/managersCockpit cutoffsOf).
        actualArrival: shipmentTable.actualArrival,
        actualDeliveryDate: shipmentTable.actualDeliveryDate,
        etaWarehouse: shipmentTable.etaWarehouse,
        warehouseReceivedDate: shipmentTable.warehouseReceivedDate,
        plannedDeliveryDate: shipmentTable.plannedDeliveryDate,
        closingDate: shipmentTable.closingDate,
        closingTime: shipmentTable.closingTime,
        vgmClosing: shipmentTable.vgmClosing,
        vgmClosingTime: shipmentTable.vgmClosingTime,
        vgm: shipmentTable.vgm,
        siClosing: shipmentTable.siClosing,
        siClosingTime: shipmentTable.siClosingTime,
        shippingInstructions: shipmentTable.shippingInstructions,
        ams: shipmentTable.ams,
        amsDeadline: shipmentTable.amsDeadline,
        amsDeadlineTime: shipmentTable.amsDeadlineTime,
        isf: shipmentTable.isf,
        isfDeadline: shipmentTable.isfDeadline,
        isfDeadlineTime: shipmentTable.isfDeadlineTime,
      })
      .from(shipmentTable)
      .where(and(
        eq(shipmentTable.companyId, companyId),
        isNull(shipmentTable.deletedAt),
        ACTIVE,
        sql`(${dateAhead} OR (${notLeft} AND (${cutoffAhead} OR ${passedBeforeEtd} OR ${filingDue} OR ${passedLately})))`,
      ))
      .orderBy(desc(shipmentTable.createdAt), desc(shipmentTable.id))
      .limit(limit);
  }

  /**
   * The active shipments whose dates may need a look: something actual happened or a plan has passed,
   * or the customer was told something, or a source proposes a date. The rules are lib/trackingAttention;
   * this only keeps them from reading every shipment. When there are more than `limit`, the ones that
   * happened longest ago stay: those are the most likely past the tax date or delivered and not billed.
   */
  async trackingAttentionCandidates(companyId: string, limit: number) {
    return this.db
      .select({
        id: shipmentTable.id,
        jobNumber: shipmentTable.jobNumber,
        customerId: shipmentTable.customerId,
        customer: shipmentTable.customer,
        tradeDirection: shipmentTable.tradeDirection,
        freightMode: shipmentTable.freightMode,
        department: shipmentTable.department,
        status: shipmentTable.status,
        estimatedDeparture: shipmentTable.estimatedDeparture,
        actualDeparture: shipmentTable.actualDeparture,
        estimatedArrival: shipmentTable.estimatedArrival,
        actualArrival: shipmentTable.actualArrival,
        etaWarehouse: shipmentTable.etaWarehouse,
        warehouseReceivedDate: shipmentTable.warehouseReceivedDate,
        plannedDeliveryDate: shipmentTable.plannedDeliveryDate,
        actualDeliveryDate: shipmentTable.actualDeliveryDate,
      })
      .from(shipmentTable)
      .where(and(
        eq(shipmentTable.companyId, companyId),
        isNull(shipmentTable.deletedAt),
        ACTIVE,
        sql`(
          ${shipmentTable.actualDeparture} IS NOT NULL OR ${shipmentTable.actualArrival} IS NOT NULL OR ${shipmentTable.actualDeliveryDate} IS NOT NULL
          OR ${shipmentTable.estimatedArrival} < ${TODAY} OR ${shipmentTable.estimatedDeparture} < ${TODAY}
          OR EXISTS (SELECT 1 FROM ${shipmentCustomerNoticeTable} told WHERE told.shipment_id = ${shipmentTable.id} AND told.deleted_at IS NULL)
          OR EXISTS (SELECT 1 FROM ${containerTable} box WHERE box.shipment_id = ${shipmentTable.id} AND box.deleted_at IS NULL AND (box.free_time_days IS NOT NULL OR box.last_free_day IS NOT NULL))
          OR EXISTS (SELECT 1 FROM ${shipmentTrackingEventTable} proposed WHERE proposed.shipment_id = ${shipmentTable.id} AND proposed.effect = 'proposed' AND proposed.deleted_at IS NULL)
        )`,
      ))
      // LEAST skips the dates a job doesn't have; one with none of them comes after, the newest first.
      .orderBy(
        sql`LEAST(${shipmentTable.actualDeparture}, ${shipmentTable.actualArrival}, ${shipmentTable.actualDeliveryDate}) ASC NULLS LAST`,
        desc(shipmentTable.createdAt),
      )
      .limit(limit);
  }

  /**
   * Every active job of the company as Shipments → Managers reads it, the newest first: what
   * lib/trackingAttention needs, who handles it, its cut-offs with their statuses, customs, the
   * booking confirmation, the claim flag, and the columns the step 2 rules go by (lib/managersCockpit
   * and lib/managersCockpitExtra) - with whether the customer was sent an arrival notice, so that
   * needs no read of its own. The rules are there; this judges nothing.
   */
  async managersCockpitRows(companyId: string, limit: number) {
    return this.db
      .select(this.cockpitColumns())
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), ACTIVE))
      .orderBy(desc(shipmentTable.createdAt), desc(shipmentTable.id))
      .limit(limit);
  }

  /**
   * The company's live jobs that are no longer active - Invoiced, or cancelled - whose Claim field
   * says Yes for an open cargo claim (HAS_OPEN_CARGO_CLAIM), the newest first, with
   * managersCockpitRows' columns: an open cargo claim's notice deadline and suit time bar run on
   * after the job is billed or cancelled (X8), so Shipments → Managers reads them for their claims.
   * Together with managersCockpitRows' jobs that have a claim, the rows the list's tile=claims opens
   * (TILE_PREDICATES.claims). It judges nothing.
   */
  async managersCockpitClaimOnlyRows(companyId: string, limit: number) {
    return this.db
      .select(this.cockpitColumns())
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), sql`NOT (${ACTIVE})`, eq(shipmentTable.claim, "Yes"), HAS_OPEN_CARGO_CLAIM))
      .orderBy(desc(shipmentTable.createdAt), desc(shipmentTable.id))
      .limit(limit);
  }

  /** The columns Shipments → Managers reads of a job (lib/managersCockpit OpsCockpitJob). */
  private cockpitColumns() {
    return {
      id: shipmentTable.id,
      jobNumber: shipmentTable.jobNumber,
      customer: shipmentTable.customer,
      tradeDirection: shipmentTable.tradeDirection,
      freightMode: shipmentTable.freightMode,
      department: shipmentTable.department,
      status: shipmentTable.status,
      // Whose the main carriage is to book (lib/managersCockpit weBookMainCarriage).
      incotermOrigin: shipmentTable.incotermOrigin,
      incotermDestination: shipmentTable.incotermDestination,
      // What a remeasurement from Warehouse is checked against (lib/managersCockpitExtra remeasurementSignals).
      pcs: shipmentTable.pcs,
      totalWeightTons: shipmentTable.totalWeightTons,
      totalVolumeCbm: shipmentTable.totalVolumeCbm,
      estimatedDeparture: shipmentTable.estimatedDeparture,
      actualDeparture: shipmentTable.actualDeparture,
      estimatedArrival: shipmentTable.estimatedArrival,
      actualArrival: shipmentTable.actualArrival,
      etaWarehouse: shipmentTable.etaWarehouse,
      warehouseReceivedDate: shipmentTable.warehouseReceivedDate,
      plannedDeliveryDate: shipmentTable.plannedDeliveryDate,
      actualDeliveryDate: shipmentTable.actualDeliveryDate,
      personInCharge: shipmentTable.personInCharge,
      holidayCover: shipmentTable.holidayCover,
      closingDate: shipmentTable.closingDate,
      vgmClosing: shipmentTable.vgmClosing,
      vgmClosingTime: shipmentTable.vgmClosingTime,
      vgm: shipmentTable.vgm,
      siClosing: shipmentTable.siClosing,
      siClosingTime: shipmentTable.siClosingTime,
      shippingInstructions: shipmentTable.shippingInstructions,
      ams: shipmentTable.ams,
      amsDeadline: shipmentTable.amsDeadline,
      amsDeadlineTime: shipmentTable.amsDeadlineTime,
      isf: shipmentTable.isf,
      isfDeadline: shipmentTable.isfDeadline,
      isfDeadlineTime: shipmentTable.isfDeadlineTime,
      customsPriority: shipmentTable.customsPriority,
      // A release a later document took back is none (customsUrgency), as the Customs page's urgent filter reads it.
      customsStatus: CUSTOMS_STATUS_UNRELEASED,
      customsDeadline: shipmentTable.customsDeadline,
      bookingConfirmation: shipmentTable.bookingConfirmation,
      claim: shipmentTable.claim,
      cargoReadinessDate: shipmentTable.cargoReadinessDate,
      pickupDate: shipmentTable.pickupDate,
      closingTime: shipmentTable.closingTime,
      masterBolNumber: shipmentTable.masterBolNumber,
      masterBolType: shipmentTable.masterBolType,
      originalsReceivedDate: CARRIER_DAY.originalsReceivedDate,
      telexReleaseReceivedDate: CARRIER_DAY.telexReleaseReceivedDate,
      deliveryOrderDate: CARRIER_DAY.deliveryOrderDate,
      houseBolType: shipmentTable.houseBolType,
      houseBolRelease: shipmentTable.houseBolRelease,
      bolDraft: shipmentTable.bolDraft,
      plateNumber: shipmentTable.plateNumber,
      creditCheck: shipmentTable.creditCheck,
      dangerous: shipmentTable.dangerous,
      loadType: shipmentTable.loadType,
      masterJobId: shipmentTable.masterJobId,
      customsProcedure: shipmentTable.customsProcedure,
      customsOffice: shipmentTable.customsOffice,
      mrn: shipmentTable.mrn,
      warehouseReleasedDate: shipmentTable.warehouseReleasedDate,
      createdAt: shipmentTable.createdAt,
      updatedAt: shipmentTable.updatedAt,
      // The job's id named with its table: in a select of one table Drizzle writes the column bare ("id"), and inside
      // the subquery that is the notice's own id, so no notice would ever be found.
      arrivalNoticeSent: sql<boolean>`EXISTS (
        SELECT 1 FROM ${shipmentCustomerNoticeTable} told
        WHERE told.shipment_id = "shipment"."id" AND told.kind = 'arrival_notice' AND told.deleted_at IS NULL
      )`,
    };
  }

  /**
   * The jobs the Money tab of Shipments → Managers reads (lib/managersMoney): every ACTIVE job as
   * managersCockpitRows reads them - the same columns, keep the two lists the same, but for
   * `arrivalNoticeSent`, which no money rule reads and which costs a subquery a row - PLUS the
   * jobs that read Invoiced and are not cancelled, and were either taxed or last changed on
   * `invoicedSince` or later: the tax date is the ATA, an export's ATD, the delivery of a Domestic
   * job or one of the Road Department (the rule of lib/managersCockpit unbilledTaxDate, as
   * TAX_DATE_REACHED reads it); the last change is the Prague day of `updated_at`, so a job with an
   * old tax date that was invoiced lately - or has no tax date at all - is still read. That takes
   * a job too many (one merely edited lately), never one too few; the caller caps them. A supplier
   * invoice that comes after billing, an estimate nobody invoiced and a loss are about exactly
   * those jobs, and the cockpit's read has none of them.
   *
   * With each job its Invoicing Status (which of the two it is) and its linked customer. Each
   * group is read the newest first up to its own limit (`limits`), so many active jobs never
   * crowd out the invoiced ones, and the rows come the newest first. One statement - both groups
   * from one snapshot, so no job is read in both - and it judges nothing.
   */
  async managersMoneyRows(companyId: string, invoicedSince: string, limits: { active: number; invoiced: number }, creditOwedIds: readonly string[] = []) {
    const taxDate = sql`CASE
      WHEN ${IS_DELIVERY_DATED} THEN ${shipmentTable.actualDeliveryDate}
      WHEN lower(${shipmentTable.tradeDirection}) = 'export' THEN ${shipmentTable.actualDeparture}
      ELSE ${shipmentTable.actualArrival} END`;
    // GREATEST skips a tax date the job does not have.
    const invoicedLately = sql`(${INVOICED} AND ${NOT_CANCELLED} AND GREATEST(${taxDate}, (${shipmentTable.updatedAt} AT TIME ZONE 'Europe/Prague')::date) >= ${invoicedSince}::date)`;
    const columns = {
      id: shipmentTable.id,
      jobNumber: shipmentTable.jobNumber,
      customer: shipmentTable.customer,
      tradeDirection: shipmentTable.tradeDirection,
      freightMode: shipmentTable.freightMode,
      department: shipmentTable.department,
      status: shipmentTable.status,
      incotermOrigin: shipmentTable.incotermOrigin,
      incotermDestination: shipmentTable.incotermDestination,
      pcs: shipmentTable.pcs,
      totalWeightTons: shipmentTable.totalWeightTons,
      totalVolumeCbm: shipmentTable.totalVolumeCbm,
      estimatedDeparture: shipmentTable.estimatedDeparture,
      actualDeparture: shipmentTable.actualDeparture,
      estimatedArrival: shipmentTable.estimatedArrival,
      actualArrival: shipmentTable.actualArrival,
      etaWarehouse: shipmentTable.etaWarehouse,
      warehouseReceivedDate: shipmentTable.warehouseReceivedDate,
      plannedDeliveryDate: shipmentTable.plannedDeliveryDate,
      actualDeliveryDate: shipmentTable.actualDeliveryDate,
      personInCharge: shipmentTable.personInCharge,
      holidayCover: shipmentTable.holidayCover,
      closingDate: shipmentTable.closingDate,
      vgmClosing: shipmentTable.vgmClosing,
      vgmClosingTime: shipmentTable.vgmClosingTime,
      vgm: shipmentTable.vgm,
      siClosing: shipmentTable.siClosing,
      siClosingTime: shipmentTable.siClosingTime,
      shippingInstructions: shipmentTable.shippingInstructions,
      ams: shipmentTable.ams,
      amsDeadline: shipmentTable.amsDeadline,
      amsDeadlineTime: shipmentTable.amsDeadlineTime,
      isf: shipmentTable.isf,
      isfDeadline: shipmentTable.isfDeadline,
      isfDeadlineTime: shipmentTable.isfDeadlineTime,
      customsPriority: shipmentTable.customsPriority,
      customsStatus: CUSTOMS_STATUS_UNRELEASED,
      customsDeadline: shipmentTable.customsDeadline,
      bookingConfirmation: shipmentTable.bookingConfirmation,
      claim: shipmentTable.claim,
      cargoReadinessDate: shipmentTable.cargoReadinessDate,
      pickupDate: shipmentTable.pickupDate,
      closingTime: shipmentTable.closingTime,
      masterBolNumber: shipmentTable.masterBolNumber,
      masterBolType: shipmentTable.masterBolType,
      originalsReceivedDate: CARRIER_DAY.originalsReceivedDate,
      telexReleaseReceivedDate: CARRIER_DAY.telexReleaseReceivedDate,
      deliveryOrderDate: CARRIER_DAY.deliveryOrderDate,
      houseBolType: shipmentTable.houseBolType,
      houseBolRelease: shipmentTable.houseBolRelease,
      bolDraft: shipmentTable.bolDraft,
      plateNumber: shipmentTable.plateNumber,
      creditCheck: shipmentTable.creditCheck,
      dangerous: shipmentTable.dangerous,
      loadType: shipmentTable.loadType,
      masterJobId: shipmentTable.masterJobId,
      customsProcedure: shipmentTable.customsProcedure,
      customsOffice: shipmentTable.customsOffice,
      mrn: shipmentTable.mrn,
      warehouseReleasedDate: shipmentTable.warehouseReleasedDate,
      createdAt: shipmentTable.createdAt,
      updatedAt: shipmentTable.updatedAt,
      invoicingStatus: shipmentTable.invoicingStatus,
      customerId: shipmentTable.customerId,
    };
    const newestFirst = () => [desc(shipmentTable.createdAt), desc(shipmentTable.id)];
    const group = (which: SQL, limit: number) =>
      this.db
        .select(columns)
        .from(shipmentTable)
        .where(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), which))
        .orderBy(...newestFirst())
        .limit(limit);
    // The invoiced jobs that owe their customer a credit (Invoicing names them, M3), however long ago they were
    // invoiced: a credit owed leaves a job Invoiced, so past the lookback it would show nowhere. All of them in a group
    // of their own, and none in the lately invoiced group: its limit is the other jobs' alone, so a credit owed never
    // crowds out a job invoiced lately without the read saying it was capped (the caller counts that group's rows).
    const owedIds = creditOwedIds.length ? inArray(shipmentTable.id, [...creditOwedIds]) : null;
    // The union's own order goes by the columns it hands out; the caller tells the groups apart by Invoicing Status.
    const active = group(ACTIVE, limits.active);
    const lately = group(owedIds ? and(invoicedLately, sql`NOT (${owedIds})`)! : invoicedLately, limits.invoiced);
    return (owedIds ? unionAll(active, lately, group(and(INVOICED, NOT_CANCELLED, owedIds)!, creditOwedIds.length)) : unionAll(active, lately)).orderBy(...newestFirst());
  }

  /**
   * How many ACTIVE jobs name this e-mail in Handled By, and how many in Holiday Cover - the Users
   * page's warning before a user is deactivated (D13). Handled By is matched by the list's own
   * filter (handledByMatch), Holiday Cover the same way; `email` is a person's, lower-cased.
   */
  async handledByCounts(companyId: string, email: string): Promise<{ handledBy: number; covers: number }> {
    const [row] = await this.db
      .select({
        handledBy: sql<number>`(count(*) FILTER (WHERE ${handledByMatch(email)!}))::int`,
        covers: sql<number>`(count(*) FILTER (WHERE ${personEmailOf(shipmentTable.holidayCover)} = ${email}))::int`,
      })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), ACTIVE));
    return { handledBy: row?.handledBy ?? 0, covers: row?.covers ?? 0 };
  }

  /** Those of these shipments whose ETD or ETA moved lately (the list's "ETD / ETA moved" tile), by id. */
  async dateMovedLately(companyId: string, shipmentIds: readonly string[]): Promise<string[]> {
    if (shipmentIds.length === 0) return [];
    const rows = await this.db
      .select({ id: shipmentTable.id })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, [...shipmentIds]), isNull(shipmentTable.deletedAt), DATE_MOVED_LATELY));
    return rows.map((r) => r.id);
  }

  /** The reference fields (ShipmentReference) of the company's live shipments: what the reference backfill reads. */
  async referencesOf(companyId: string): Promise<ShipmentReference[]> {
    return this.db
      .select(REFERENCE_FIELDS)
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)));
  }

  /**
   * One live shipment's reference fields, read inside its write turn: what every write before the
   * turn was taken has left. Null when there is no such shipment.
   */
  async referenceInTurn(tx: Tx, id: string, companyId: string): Promise<ShipmentReference | null> {
    const [row] = await tx
      .select(REFERENCE_FIELDS)
      .from(shipmentTable)
      .where(and(eq(shipmentTable.id, id), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)));
    return row ?? null;
  }

  /**
   * Renames a live shipment's reference to `to` inside a write turn - only while it still reads
   * what `to` was worked out from (`from`: its reference, Freight Mode and Load Type), so a write
   * made since wins. Null when nothing was renamed.
   */
  async renameJobNumber(
    tx: Tx,
    companyId: string,
    from: Pick<ShipmentReference, "id" | "jobNumber" | "freightMode" | "loadType">,
    to: string,
  ): Promise<ShipmentRecord | null> {
    const [row] = await tx
      .update(shipmentTable)
      .set({ jobNumber: to, updatedAt: new Date() })
      .where(
        and(
          eq(shipmentTable.id, from.id),
          eq(shipmentTable.companyId, companyId),
          isNull(shipmentTable.deletedAt),
          eq(shipmentTable.jobNumber, from.jobNumber),
          eq(shipmentTable.freightMode, from.freightMode),
          eq(shipmentTable.loadType, from.loadType),
        ),
      )
      .returning();
    return row ?? null;
  }

  /**
   * Marks a live shipment's reference final inside its write turn and gives it back as it is now:
   * what Invoicing makes the invoice number of. updatedAt stays - nothing a user sees changed.
   * Null when there is no such shipment.
   */
  async markJobNumberFinal(tx: Tx, id: string, companyId: string): Promise<string | null> {
    const [row] = await tx
      .update(shipmentTable)
      .set({ jobNumberFinal: true })
      .where(and(eq(shipmentTable.id, id), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .returning({ jobNumber: shipmentTable.jobNumber });
    return row?.jobNumber ?? null;
  }

  /**
   * The distinct values the company's live shipments hold in Handled By and in Holiday Cover: what the
   * backfill of their users' ids (services/shipmentUserLinks.service) works out an id for - a few
   * dozen people, not a row per job.
   */
  async personValuesOf(companyId: string): Promise<{ field: LinkedPersonField; value: string }[]> {
    const live = and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt));
    const [handledBy, covers] = await Promise.all([
      this.db.selectDistinct({ value: shipmentTable.personInCharge }).from(shipmentTable).where(live),
      this.db.selectDistinct({ value: shipmentTable.holidayCover }).from(shipmentTable).where(live),
    ]);
    return [...handledBy.map((r) => ({ field: "personInCharge" as const, value: r.value })), ...covers.map((r) => ({ field: "holidayCover" as const, value: r.value }))];
  }

  /**
   * Sets the user id beside a person field on the company's live shipments that still hold `value`
   * there and carry another id, in one transaction: an edit made since the read (which sets its own
   * id) is kept. updatedAt is left as it is - nobody edited the shipments, and no history line: the
   * e-mail means the same person as before. Returns the jobs changed.
   */
  async setUserLinks(companyId: string, plans: readonly UserLinkPlan[]): Promise<number> {
    if (!plans.length) return 0;
    const live = and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt));
    const otherwise = ({ field, value, userId }: UserLinkPlan) => and(eq(shipmentTable[field], value), sql`${shipmentTable[USER_ID_COLUMN[field]]} IS DISTINCT FROM ${userId}::uuid`);
    return againOnDeadlock(() => this.db.transaction(async (tx) => {
      await lockShipments(tx, and(live, or(...plans.map(otherwise))));
      const ids = new Set<string>();
      for (const plan of plans) {
        const rows = await tx
          .update(shipmentTable)
          .set({ [USER_ID_COLUMN[plan.field]]: plan.userId })
          .where(and(live, otherwise(plan)))
          .returning({ id: shipmentTable.id });
        for (const r of rows) ids.add(r.id);
      }
      return ids.size;
    }));
  }

  /** The columns that name people, of the company's live shipments: what the people backfill reads. */
  async peopleOf(companyId: string): Promise<ShipmentPeople[]> {
    return this.db
      .select({
        id: shipmentTable.id,
        personInCharge: shipmentTable.personInCharge,
        holidayCover: shipmentTable.holidayCover,
        salesPerson: shipmentTable.salesPerson,
        switchBolApprovedBy: shipmentTable.switchBolApprovedBy,
        createdBy: shipmentTable.createdBy,
        approvedBy: shipmentTable.approvedBy,
        houseBolRelease: shipmentTable.houseBolRelease,
      })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)));
  }

  /**
   * Replaces stored people values in the company's live shipments, all in one transaction: a
   * rewrite changes only the rows that still hold its `from`, so an edit made since the read is
   * kept. updatedAt is left as it is - nobody edited the shipments. Returns the values changed.
   */
  async rewritePeople(companyId: string, rewrites: PeopleRewrite[]): Promise<number> {
    if (!rewrites.length) return 0;
    const live = and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt));
    return againOnDeadlock(() => this.db.transaction(async (tx) => {
      await lockShipments(tx, and(live, or(...rewrites.map(({ field, from }) => eq(shipmentTable[field], from)))));
      let changed = 0;
      for (const { field, from, to } of rewrites) {
        const rows = await tx
          .update(shipmentTable)
          .set({ [field]: to })
          .where(and(live, eq(shipmentTable[field], from)))
          .returning({ id: shipmentTable.id });
        changed += rows.length;
      }
      return changed;
    }));
  }

  // Company-scoped full scan for the dashboard aggregates.
  /**
   * What the dashboard reads of the company's live shipments, newest first: only the columns it
   * counts and lists (not whole ~150-column rows), and none whose status is in `excludedStatuses`.
   * All of them: a limit would leave the oldest, the likeliest overdue, out of the counts unsaid.
   */
  async dashboardRows(companyId: string, excludedStatuses: string[]) {
    return this.db
      .select({
        id: shipmentTable.id,
        jobNumber: shipmentTable.jobNumber,
        shipper: shipmentTable.shipper,
        consignee: shipmentTable.consignee,
        status: shipmentTable.status,
        estimatedDeparture: shipmentTable.estimatedDeparture,
        actualDeparture: shipmentTable.actualDeparture,
        estimatedArrival: shipmentTable.estimatedArrival,
        actualArrival: shipmentTable.actualArrival,
        closingDate: shipmentTable.closingDate,
        cargoReadinessDate: shipmentTable.cargoReadinessDate,
        pickupDate: shipmentTable.pickupDate,
        // "Picked up" stands on the job's timeline; one only proposed or dismissed is no fact (lib/managersCockpit
        // timelineFactsOf). The shipment's columns are named in full: drizzle would write a bare "id" here, the event's own.
        pickedUp: sql<boolean>`EXISTS (SELECT 1 FROM ${shipmentTrackingEventTable} picked WHERE picked.shipment_id = "shipment"."id" AND picked.company_id = "shipment"."company_id" AND picked.kind = 'picked_up' AND picked.effect NOT IN ('proposed', 'dismissed') AND picked.deleted_at IS NULL)`,
      })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), or(isNull(shipmentTable.status), notInArray(shipmentTable.status, excludedStatuses))))
      .orderBy(desc(shipmentTable.createdAt));
  }
}

export const shipmentRepository = new ShipmentRepository();
