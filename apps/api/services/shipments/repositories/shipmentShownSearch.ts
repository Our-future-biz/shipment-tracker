import { sql, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { foldDiacritics, foldedHolds, joinedText, searchTokens } from "../../../lib/db/textSearch";
import { undashedContainerNumber } from "../../../lib/mainSearch";
import { cargoDimensionTable } from "../schemas/cargoDimension.schema";
import { cargoItemTable } from "../schemas/cargoItem.schema";
import { commercialInvoiceTable } from "../schemas/commercialInvoice.schema";
import { containerTable } from "../schemas/container.schema";
import { shipmentAttachmentTable } from "../schemas/shipmentAttachment.schema";
import { shipmentTable } from "../schemas/shipment.schema";

// The grid columns whose shown value is not (only) the shipment's own column: worked out from the
// cargo, container, invoice and document rows (services/shipment.service enrich and
// customsStatusFor, the web's columnConfig getComputedValue). The search looks for a word in what
// such a column shows.
//
// What it costs grows with the company's rows, hardly with the words: each table of rows is read once per
// search for all of these columns, whole for the company and grouped by job, and only when a chosen column shows
// something of it that a word could be in. Read job by job, by the index, are only the rows of a job whose Colli
// are stored as text (below) and the container and seal numbers (shipment.repository containerText). The texts are
// looked through as they are stored (lib/db/textSearch foldedHolds): folding them all would cost several times the rest.

type RowTable = PgTable & { companyId: PgColumn; deletedAt: PgColumn; shipmentId: PgColumn };

const live = (table: RowTable, companyId: string) => sql`${table} WHERE ${table.companyId} = ${companyId} AND ${table.deletedAt} IS NULL`;
const hasText = (column: PgColumn) => sql`btrim(${column}) <> ''`;

// ─── Figures of the rows ─────────────────────────────────────────────

// lib/cargoVolume cargoNum, in SQL: a cargo row's figure is free text, a "," in it is a point, and text without a
// number is 0. A plain number ("12", "150.5"), as nearly all are, is taken as it is, before any regular expression.
const figure = (column: PgColumn) =>
  sql`CASE WHEN ${column} IN ('', '.') THEN 0 WHEN translate(${column}, '0123456789', '') IN ('', '.') THEN ${column}::numeric
    ELSE COALESCE(substring(regexp_replace(regexp_replace(${column}, '[^0-9.,-]', '', 'g'), ',', '.') from '^-?(?:[0-9]+[.]?[0-9]*|[.][0-9]+)')::numeric, 0) END`;

/** A figure as the grid writes it ("1200.5"), and with the thousands separators other cards give it ("1,200.5"). */
const figureText = (value: SQL, decimals: number) => {
  const tail = sql.raw(`${"9".repeat(decimals)}`);
  const written = (whole: string) => sql`rtrim(to_char(round(${value}, ${sql.raw(String(decimals))}), 'FM${sql.raw(whole)}.${tail}'), '.')`;
  return sql`${written("999999999999990")} || ' ' || ${written("999,999,999,999,990")}`;
};

/** A word that can be (part of) a figure. */
const isFigure = (word: string) => /^[\d.,]+$/.test(word);

const i = cargoItemTable;
const c = containerTable;
const d = cargoDimensionTable;
const inv = commercialInvoiceTable;
const a = shipmentAttachmentTable;

const VOLUME_PER_PIECE = sql`COALESCE(${sql.join(
  [d.lengthCm, d.widthCm, d.heightCm].map((size) => sql`NULLIF(GREATEST(${figure(size)}, 0), 0)`),
  sql` * `,
)} / 1000000, ${figure(d.volumePerPcM3)})`;

// lib/typedAmount parseTypedAmount, in SQL: "12 500,50" and "12,500.50" are one amount; text that is none counts nothing.
// An amount without thousands separators but spaces ("12 500,50"), as nearly all are, is taken before the longer way.
const typedAmount = (column: PgColumn) => {
  const t = sql`regexp_replace(${column}, '[[:space:]\u00a0\u202f]', '', 'g')`;
  const plain = sql`CASE WHEN ${t} ~ ',[^.]*$' AND ${t} ~ '[.]' THEN replace(replace(${t}, '.', ''), ',', '.')
    WHEN ${t} ~ '[.]' OR ${t} ~ '^-?[1-9][0-9]{0,2}(,[0-9]{3})+$' THEN replace(${t}, ',', '')
    ELSE replace(${t}, ',', '.') END`;
  const digits = sql`translate(${column}, ' \u00a0\u202f', '')`;
  return sql`CASE WHEN ${digits} ~ '^-?[0-9]{1,12}([.,][0-9]{1,2})?$' THEN replace(${digits}, ',', '.')::numeric WHEN ${plain} ~ '^-?[0-9]{1,12}([.][0-9]{1,2})?$' THEN (${plain})::numeric ELSE 0 END`;
};

// ─── Customs status and the "received" ticks, from the documents ─────

const CLEARED = "Customs Cleared/Released";
const UNDER_CLEARANCE = "Under Customs Clearance";
const WAITING = "Waiting For Commercial Paperwork";
const PENDING = "Paperwork Verification Pending";
const VERIFIED = "Paperwork Verified";

const unescaped = (word: string) => word.replace(/\\([\\%_])/g, "$1");
/** Whether one of the words is in one of the few texts a column can show. */
const couldShow = (texts: string[], words: string[]) => words.some((word) => texts.some((text) => foldDiacritics(text).includes(unescaped(word))));

/**
 * Whether a job's paperwork is verified, asked of one job at a time: for the few jobs already picked by
 * other columns (the urgent list's released ones, the managers' cockpit's), not for a search over all of them.
 * Names its columns in full: a select from one table writes them bare, and inside here they would be the documents'.
 */
const PAPERWORK_OF_JOB = (having: SQL) =>
  sql`EXISTS (SELECT 1 FROM ${a} WHERE ${sql.raw(`"shipment_attachment"."shipment_id" = "shipment"."id" AND "shipment_attachment"."company_id" = "shipment"."company_id" AND "shipment_attachment"."deleted_at" IS NULL
    AND "shipment_attachment"."document_type" IN ('Invoice','Packing list') AND "shipment_attachment"."customs_status" <> 'declined'`)} HAVING ${having})`;
const RAW_BOTH_IN = sql.raw(`bool_or("shipment_attachment"."document_type" = 'Invoice') AND bool_or("shipment_attachment"."document_type" = 'Packing list')`);
const RAW_VERIFIED = sql`${RAW_BOTH_IN} AND ${sql.raw(`bool_and("shipment_attachment"."customs_status" = 'approved')`)}`;
const STORED_CLEARED = sql.raw(`"shipment"."customs_status" = '${CLEARED}'`);

/** The job does not show Customs Cleared/Released: it was not released, or a document added since takes the release back. */
export const NOT_SHOWN_RELEASED = sql`(NOT (${STORED_CLEARED}) OR NOT ${PAPERWORK_OF_JOB(RAW_VERIFIED)})`;

/** The stored customs status, but a release its paperwork no longer bears out reads as the shipment shows it. */
export const CUSTOMS_STATUS_UNRELEASED = sql<string>`CASE WHEN ${STORED_CLEARED} AND NOT ${PAPERWORK_OF_JOB(RAW_VERIFIED)}
  THEN CASE WHEN ${PAPERWORK_OF_JOB(RAW_BOTH_IN)} THEN 'Paperwork Verification Pending' ELSE 'Waiting For Commercial Paperwork' END
  ELSE ${sql.raw(`"shipment"."customs_status"`)} END`;

// ─── The columns ─────────────────────────────────────────────────────

const SHOWN_COLUMNS = [
  "cargoDescription",
  "hsCode",
  "typeOfPackages",
  "pcs",
  "totalWeightTons",
  "totalVolumeCbm",
  "containerTypeSummary",
  "totalTeu",
  "commercialInvoiceValue",
  "customsStatus",
  "csRecvInvoice",
  "csRecvPacking",
];
/** Left out of the plain text the search reads (shipment.repository searchedColumns), which would find values no longer shown. */
export const isShownColumn = (key: string): boolean => SHOWN_COLUMNS.includes(key);

/** `rows` (one line per job: shipment_id and what is read of the job's rows) beside each shipment. */
const beside = (alias: string, rows: SQL) => sql`LEFT JOIN (${rows}) ${sql.raw(alias)} ON ${sql.raw(alias)}.shipment_id = ${shipmentTable.id}`;

// A container's type by the name it has today (lib/containerTares containerType). No parameters: it is grouped by too.
const shownType = sql`regexp_replace(btrim(${c.type}), '^(\\d\\d'')\\s*GP$', '\\1 DC', 'i')`;

/** What the search reads beside the shipment: joins, more text of the job, and whether a word is in its cargo rows. */
function shownRows(companyId: string, keys: ReadonlySet<string> | undefined, words: string[]) {
  const s = shipmentTable;
  // All fields: the job's own description and HS code are in its text already; of the rows, the cargo's are searched.
  const chosen = (key: string) => (keys ? keys.has(key) : false);
  const joins: SQL[] = [];
  const text: SQL[] = [];
  const figures = words.some(isFigure);
  const weight = chosen("totalWeightTons") && figures;
  const volume = chosen("totalVolumeCbm") && figures;
  const teu = chosen("totalTeu") && figures;
  const colli = chosen("pcs") && figures;

  // The cargo rows' text, and which of it the job has: only without any does the value stored on the job show.
  const itemText = keys ? [...(chosen("cargoDescription") ? [i.cargoDescription] : []), ...(chosen("hsCode") ? [i.hsCode] : []), ...(chosen("typeOfPackages") ? [i.packageType] : [])] : [i.cargoDescription, i.hsCode];
  if (itemText.length || colli) {
    const joined = itemText.length === 1 ? sql`${itemText[0]}` : sql`concat_ws(' ', ${sql.join(itemText, sql`, `)})`;
    const columns = [
      ...(itemText.length ? words.map((word, at) => sql`bool_or(${foldedHolds(joined, word)}) AS ${sql.raw(`word${at}`)}`) : []),
      ...(chosen("cargoDescription") ? [sql`bool_or(${hasText(i.cargoDescription)}) AS description`] : []),
      ...(chosen("hsCode") ? [sql`bool_or(${hasText(i.hsCode)}) AS hs_code`] : []),
      ...(chosen("typeOfPackages") ? [sql`bool_or(${hasText(i.packageType)}) AS package_type`] : []),
      ...(colli ? [sql`sum(${figure(i.pieces)}) AS pieces`] : []),
    ];
    joins.push(beside("items", sql`SELECT ${i.shipmentId}, ${sql.join(columns, sql`, `)} FROM ${live(i, companyId)} GROUP BY ${i.shipmentId}`));
  }

  // "2× 40' HC": how many containers of each type; their package types, packages and TEU.
  if (chosen("containerTypeSummary") || chosen("typeOfPackages") || teu || colli) {
    joins.push(
      beside(
        "boxes",
        sql`SELECT b.shipment_id, string_agg(concat_ws(' ', CASE WHEN b.type <> '' THEN b.boxes || '× ' || b.type END), ' ') AS types, string_agg(b.package_type, ' ') AS package_type,
          bool_or(b.has_package_type) AS has_package_type, sum(b.packages) AS packages, sum(b.teu) AS teu
        FROM (SELECT ${c.shipmentId}, ${shownType} AS type, count(*) AS boxes, string_agg(${c.packageType}, ' ') AS package_type, bool_or(${hasText(c.packageType)}) AS has_package_type,
          sum(${colli ? figure(c.packages) : sql`0`}) AS packages, sum(${teu ? figure(c.teu) : sql`0`}) AS teu
          FROM ${live(c, companyId)} GROUP BY ${c.shipmentId}, ${shownType}) b GROUP BY b.shipment_id`,
      ),
    );
  }
  if (weight || volume || colli) {
    const columns = [
      ...(colli ? [sql`sum(${figure(d.pieces)}) AS pieces`] : []),
      ...(weight ? [sql`sum(${figure(d.pieces)} * ${figure(d.weightPerPcKg)}) AS weight`] : []),
      ...(volume ? [sql`sum(${figure(d.pieces)} * ${VOLUME_PER_PIECE}) AS volume`] : []),
    ];
    joins.push(beside("sizes", sql`SELECT ${d.shipmentId}, ${sql.join(columns, sql`, `)} FROM ${live(d, companyId)} GROUP BY ${d.shipmentId}`));
  }

  // What the rows give, and the value stored on the job only where they give none.
  if (chosen("cargoDescription")) text.push(sql`CASE WHEN items.description IS NOT TRUE THEN ${s.cargoDescription} END`);
  if (chosen("hsCode")) text.push(sql`CASE WHEN items.hs_code IS NOT TRUE THEN ${s.hsCode} END`);
  if (chosen("typeOfPackages")) text.push(sql`boxes.package_type`, sql`CASE WHEN items.package_type IS NOT TRUE AND boxes.has_package_type IS NOT TRUE THEN ${s.typeOfPackages} END`);
  if (chosen("containerTypeSummary")) text.push(sql`boxes.types`);
  // A figure is searched without its minus: a word that is a figure has none.
  const total = (value: SQL, decimals: number, stored?: SQL) => {
    const shown = figureText(sql`abs(${value})`, decimals);
    return stored ? sql`CASE WHEN COALESCE(${value}, 0) <> 0 THEN ${shown} ELSE ${stored} END` : sql`CASE WHEN ${value} <> 0 THEN ${shown} END`;
  };
  // The containers' packages, else the cargo rows' pieces, else the dimension rows' (lib/cargoProjection projectCargo).
  if (colli) text.push(total(sql`COALESCE(NULLIF(boxes.packages, 0), NULLIF(items.pieces, 0), sizes.pieces)`, 2, sql`${s.pcs}`));
  else if (chosen("pcs")) {
    // No word is a figure, so only a stored text ("approx. 5") can hold one: the few jobs with such a text are asked one by one.
    const none = (table: RowTable, column: PgColumn) =>
      sql`COALESCE((SELECT sum(${figure(column)}) FROM ${live(table, companyId)} AND ${table.shipmentId} = ${s.id}), 0) = 0`;
    text.push(sql`CASE WHEN ${s.pcs} ~ '[^0-9., ]' THEN CASE WHEN ${none(c, c.packages)} AND ${none(i, i.pieces)} AND ${none(d, d.pieces)} THEN ${s.pcs} END END`);
  }
  // Shown in kg, stored in tons.
  if (weight) text.push(total(sql`sizes.weight`, 2, figureText(sql`abs(${s.totalWeightTons} * 1000)`, 2)));
  if (volume) text.push(total(sql`sizes.volume`, 3, figureText(sql`abs(${s.totalVolumeCbm})`, 4)));
  if (teu) text.push(total(sql`boxes.teu`, 2));

  // Invoice Value: the commercial invoices' total per currency ("12,500 USD"), else the one typed on the job.
  if (chosen("commercialInvoiceValue")) {
    joins.push(
      beside(
        "invoices",
        sql`SELECT t.shipment_id, string_agg(${figureText(sql`t.total`, 2)} || ' ' || t.currency, ' ') AS value
        FROM (SELECT v.shipment_id, v.currency, sum(v.amount) AS total FROM (SELECT ${inv.shipmentId}, upper(btrim(${inv.currency})) AS currency, ${typedAmount(inv.value)} AS amount FROM ${live(inv, companyId)} OFFSET 0) v
          WHERE v.amount <> 0 GROUP BY v.shipment_id, v.currency) t GROUP BY t.shipment_id`,
      ),
    );
    text.push(sql`COALESCE(invoices.value, ${s.commercialInvoiceValue}::text)`);
  }

  // The documents say the customs status (lib/managersCockpitExtra shownCustomsStatus, rule for rule): a declined one
  // stands for nothing; verified once an invoice and a packing list are in and every one is approved.
  const status = chosen("customsStatus") && couldShow([WAITING, PENDING, VERIFIED, UNDER_CLEARANCE, CLEARED], words);
  const ticks = couldShow(["yes", "no"], words)
    ? [
        ...(chosen("csRecvInvoice") ? [{ set: s.csRecvInvoice, has: sql`papers.invoice` }] : []),
        ...(chosen("csRecvPacking") ? [{ set: s.csRecvPacking, has: sql`papers.packing` }] : []),
      ]
    : [];
  if (status || ticks.length) {
    joins.push(
      beside(
        "papers",
        sql`SELECT ${a.shipmentId}, bool_or(${a.documentType} = 'Invoice') AS invoice, bool_or(${a.documentType} = 'Packing list') AS packing, bool_and(${a.customsStatus} = 'approved') AS approved
        FROM ${live(a, companyId)} AND ${a.documentType} IN ('Invoice', 'Packing list') AND ${a.customsStatus} <> 'declined' GROUP BY ${a.shipmentId}`,
      ),
    );
  }
  if (status)
    text.push(sql`CASE WHEN (papers.invoice AND papers.packing) IS NOT TRUE THEN ${WAITING} WHEN NOT papers.approved THEN ${PENDING}
      WHEN ${s.customsStatus} IN (${UNDER_CLEARANCE}, ${CLEARED}) THEN ${s.customsStatus} ELSE ${VERIFIED} END`);
  // A "received" tick reads Yes or No: what was set by hand, else whether the document is there (the web's lib/customsReceived).
  for (const { set, has } of ticks) text.push(sql`CASE WHEN ${set} IN ('yes', 'no') THEN ${set} WHEN ${set} = '' THEN CASE WHEN ${has} THEN 'yes' ELSE 'no' END END`);

  return { joins, text, inRows: (at: number) => (itemText.length ? sql`items.${sql.raw(`word${at}`)}` : undefined) };
}

/**
 * The company's jobs whose shown text holds every word of `search`: in `text` (of the shipment itself), in the
 * worked-out columns among `keys` - or, searching all fields (no keys), in the cargo rows' descriptions and HS codes -
 * or as `orWord` finds it. One read of the shipments with their rows beside them; undefined for no words.
 */
export function jobsShowing(
  companyId: string,
  search: string,
  text: (PgColumn | SQL)[],
  keys: string[] | undefined,
  orWord: (word: string) => (SQL | undefined)[],
): SQL | undefined {
  const words = searchTokens(search);
  if (!words.length) return undefined;
  const rows = shownRows(companyId, keys && new Set(keys), words);
  const everyWord = words.map((word, at) => {
    // A container's number typed with its dash (TESU206152-7) is kept without it: looked for in the same text, nothing more is read.
    const container = undashedContainerNumber(word);
    const ways = [foldedHolds(sql`shown.text`, word), container ? foldedHolds(sql`shown.text`, container) : undefined, rows.inRows(at), ...orWord(word)].filter((x): x is SQL => !!x);
    return sql`(${sql.join(ways, sql` OR `)})`;
  });
  // OFFSET 0: the text is put together once per job, not once per word.
  return sql`${shipmentTable.id} IN (SELECT ${shipmentTable.id} FROM ${shipmentTable} ${sql.join(rows.joins, sql` `)}
    CROSS JOIN LATERAL (SELECT ${joinedText([...text, ...rows.text])} AS text OFFSET 0) shown
    WHERE ${shipmentTable.companyId} = ${companyId} AND ${sql.join(everyWord, sql` AND `)})`;
}
