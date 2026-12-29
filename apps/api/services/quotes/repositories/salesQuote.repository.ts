import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { BUSINESS_TZ } from "../../../lib/businessDate";
import { isUniqueViolation } from "../../../lib/db/errors";
import { TenantRepository } from "../../../lib/db/repository";
import type { StoredFx } from "../lib/quoteFx";
import { TARIFF_CHECK_STATUSES } from "../lib/tariffOvernight";
import { db } from "../db/db";
import { quoteTable, type NewQuoteRecord, type QuoteRecord, type SalesQuoteRecord } from "../schemas/quote.schema";
import { quoteInquiryTable } from "../schemas/quoteInquiry.schema";
import { isPlainObject } from "../utils/quoteDocument.utils";
import {
  AWAITING,
  OPEN,
  SENT_EVIDENCE,
  columnsOf,
  legacyUnreadable,
  mirrorOf,
  stateOf,
  type LifecycleState,
  type TimelineEntry,
} from "../utils/quoteLifecycle.utils";
import { COMBINING_MARKS, FINAL_SIGMA, FOLD_FROM, FOLD_TO, SIGMA } from "../utils/quoteSearch.utils";
import { foldSql } from "../../../lib/db/textSearch";
import { plainReferenceSearched, plainSalesReference } from "../../../lib/salesReference";
import { plainSalesReferenceSql as plainNumber } from "../../../lib/db/salesReferenceSql";
import { REVISION_SUFFIX, plainQuoteNumberSql, startsWithSql } from "../lib/quoteNumberSql";
import type { QuoteColumnFilter, QuoteFilterColumn } from "../utils/quoteColumnFilters.utils";

// A quote's reference without the letters of its Freight Mode (lib/salesReference): what a reference
// is looked up, counted, grouped and sorted by, so QCZ20261109001 and QCZLCL20261109001 name one quote.
// The expression of quote_company_plain_number_idx, so a lookup by it is an index probe.
const PLAIN_NUMBER = plainQuoteNumberSql(quoteTable.quoteNumber);

// What a sales quote is: a row whose status column is filled. Rows of the old quotes module
// share the table and have none. This is the one place the rule is written; a sales quote
// written by code from before the server owned the lifecycle carries its status in the document
// only, and becomes one when it is adopted (adoptPending, loadLive).
const isSalesQuote = isNotNull(quoteTable.status);

export function isSalesRow(row: QuoteRecord): row is SalesQuoteRecord {
  return row.status !== null;
}

// Whether the lifecycle columns of a row have to be filled from its document (again): a sales
// quote never adopted, or one whose document says something else than its columns. Only code
// from before the server owned the lifecycle writes such rows. The same facts, compared the same
// way, as in quote_adopt_lifecycle (migration 0004), which then does the work. The columns are
// written out with their table on purpose: the function's output columns carry the same names
// and would be meant otherwise.
const needsAdoption = sql<boolean>`(SELECT d.status IS NOT NULL AND (
  quote.status IS DISTINCT FROM d.status OR quote.substatus IS DISTINCT FROM d.substatus
  OR quote.lost_reason IS DISTINCT FROM d.lost_reason OR quote.lost_comment IS DISTINCT FROM d.lost_comment
  OR quote.sent_at IS DISTINCT FROM d.sent_at OR quote.decided_at IS DISTINCT FROM d.decided_at
  OR quote.valid_until IS DISTINCT FROM d.valid_until OR quote.owner_label IS DISTINCT FROM d.owner_label)
  FROM quote_lifecycle_of(quote.data) d)`;

// A list of keys as ONE parameter: drizzle would expand a JavaScript array into a placeholder
// per item.
const textArray = (keys: string[]) => sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb))`;

// Lines added to the end of a quote's history, joined to what the document is written with. A history that is no list starts anew.
const withHistory = (entries: readonly TimelineEntry[]) => sql`|| jsonb_build_object('timeline', (CASE WHEN jsonb_typeof(${quoteTable.data}->'timeline') = 'array' THEN ${quoteTable.data}->'timeline' ELSE '[]'::jsonb END)
            || coalesce(${JSON.stringify(entries)}::jsonb, '[]'::jsonb))`;

// The document with its owner mirror (data.salesOwner, a key only the server writes) set to
// `label`; a document that is no object is left as it is.
const documentIsObject = sql`jsonb_typeof(${quoteTable.data}) = 'object'`;
const withSalesOwner = (label: string) =>
  sql`CASE WHEN ${documentIsObject} THEN ${quoteTable.data} || jsonb_build_object('salesOwner', ${label}::text) ELSE ${quoteTable.data} END`;

// The revision of a Won quote: Won, its prices open (quoteDocument.utils isWonRevision, the same
// test - a wonRevisionOf that is a text and not empty).
const isWonRevisionRow = sql`(${quoteTable.status} = 'won' AND jsonb_typeof(${quoteTable.data}->'wonRevisionOf') = 'string' AND ${quoteTable.data}->>'wonRevisionOf' <> '')`;

// A quote in one of `statuses` - or, with `wonRevision`, a Won quote's revision.
const inStatuses = (statuses: readonly string[], wonRevision: boolean) => {
  const listed = inArray(quoteTable.status, [...statuses]);
  return wonRevision ? or(listed, isWonRevisionRow)! : listed;
};

// THE FRAGMENTS OF THE LIST QUERIES, each written once. They restate rules of
// quoteLifecycle.utils in SQL; "today" (the business day) and the moment a follow-up is due
// before are worked out in TypeScript and passed in, so SQL has no clock and no time zone of its
// own and a list is judged at the same moment as the items it returns.

// The moment a list is read at, as the rules need it: businessDay(now) and followUpDueBefore(now).
interface ListMoment {
  today: string;
  dueBefore: Date;
}

const isAwaiting = inArray(quoteTable.status, [...AWAITING]);

// The status a quote shows (effectiveStatus): Expired once the validity of a Quoted or Feedback
// quote has passed.
const shownStatus = (today: string) =>
  sql<string>`CASE WHEN ${isAwaiting} AND ${quoteTable.validUntil} < ${today}::date THEN 'expired' ELSE ${quoteTable.status} END`;

// When the customer last heard from us, for the follow-up: the last recorded contact, else the
// sending, else - for a quote that never got a sent date - its creation.
const lastContact = sql`coalesce(${quoteTable.lastContactAt}, ${quoteTable.sentAt}, ${quoteTable.createdAt})`;

// isFollowUpDue, word for word. "Not expired" is written out for a quote without a validity
// date: NOT (NULL < today) would be NULL and drop it. The rules see times in milliseconds, a
// creation date holds microseconds: compared as the rules see it, so flag and filter agree.
const followUpIsDue = ({ today, dueBefore }: ListMoment) =>
  and(
    isAwaiting,
    or(isNull(quoteTable.validUntil), gte(quoteTable.validUntil, today)),
    sql`date_trunc('milliseconds', ${lastContact}) <= ${dueBefore.toISOString()}::timestamptz`,
  );

// A quote that went out to the customer at some point, as far as its columns tell: it has a first
// sent date, or - for a quote set to Quoted before sent dates were recorded - a status that proves
// it (SENT_EVIDENCE). Judged on the status the quote has now: one that was sent without a date and
// has left such a status since is not told from a quote that was never sent.
const wasSent = sql`(${quoteTable.firstSentAt} is not null or ${inArray(quoteTable.status, [...SENT_EVIDENCE])})`;

// The rows whose moment falls on the business days from..to, either end open: from the midnight
// in Prague that starts the first day to the one that ends the last.
const onBusinessDays = (moment: PgColumn, from?: string, to?: string) =>
  and(
    from ? sql`${moment} >= (${from}::date)::timestamp AT TIME ZONE ${BUSINESS_TZ}::text` : undefined,
    to ? sql`${moment} < (${to}::date + 1)::timestamp AT TIME ZONE ${BUSINESS_TZ}::text` : undefined,
  );

/** A user of the company as a list shows and finds the owner of a quote: by e-mail, and by name too in a search. */
export interface ListOwner {
  id: string;
  email: string;
  displayName: string;
}

// A text for each owner user, by user id, as ONE JSON parameter: the users live in another
// database, so they come along with the query.
const byOwnerUser = (owners: ListOwner[], text: (owner: ListOwner) => string) =>
  sql`${JSON.stringify(Object.fromEntries(owners.map((owner) => [owner.id, text(owner)])))}::jsonb`;

// The owner a list shows (SalesQuoteItem.ownerName): the owner user's e-mail as the users have it
// now, else the stored label - a text nobody is linked to, or the label of somebody no longer
// among the users. Empty counts as missing. Without the users only the label is known.
const shownOwner = (owners: ListOwner[]) =>
  owners.length
    ? sql`coalesce(nullif(${byOwnerUser(owners, (owner) => owner.email)} ->> ${quoteTable.ownerUserId}::text, ''), nullif(${quoteTable.ownerLabel}, ''))`
    : sql`nullif(${quoteTable.ownerLabel}, '')`;

// The text of a quote a search looks through, folded the way foldDiacritics folds the words
// looked for (quoteSearch.utils: the same steps, the same constants). One sub-select per row:
// the document is unpacked once for all its fields and the text is built once however many words
// are looked for. A document that is no object has no fields instead of failing the whole list.
// The owner is found by the stored label and - for a quote of a user - by that user's name and
// e-mail as the users have them now: a person is shown by e-mail, and typing their name still
// finds them. Air, Rail and Road are shown as "Air Freight" (the web's lib/quoteFreightMode.ts), so
// that is found too. The columns are written out with their table, as in needsAdoption.
const searchedText = (today: string, owners: ListOwner[]) => {
  const ownerUser = owners.length
    ? sql`, ${byOwnerUser(owners, (owner) => `${owner.displayName} ${owner.email}`)} ->> quote.owner_user_id::text`
    : sql``;
  return sql<string>`(SELECT replace(lower(translate(regexp_replace(normalize(concat_ws(' ',
      quote.quote_number, ${plainNumber(sql`quote.quote_number`)}, d."customerName", d."serviceType", CASE WHEN d."serviceType" IN ('Air', 'Rail', 'Road') THEN 'Freight' END, d.direction, d.origin, d.destination, d.pol, d.pod, d.commodity, d.incoterm,
      quote.owner_label${ownerUser}, quote.shipment_job_number, ${shownStatus(today)}), NFD), ${COMBINING_MARKS}, '', 'g'), ${FOLD_FROM}, ${FOLD_TO})), ${FINAL_SIGMA}, ${SIGMA})
    FROM jsonb_to_record(CASE WHEN jsonb_typeof(quote.data) = 'object' THEN quote.data ELSE '{}'::jsonb END)
      AS d("customerName" text, "serviceType" text, direction text, origin text, destination text, pol text, pod text, commodity text, incoterm text))`;
};

// A search as SQL: every word occurs in the quote's searched text, or - for a word some shipments'
// job numbers contain - the quote is one those shipments name (SAL#4). The words without such
// shipments are looked for together (LIKE ALL builds the text once); a word with them on its own.
// A reference is looked for without its letters, which the text holds too: a shipment's copy may have other ones.
const searchMatches = (typed: string[], references: string[][], today: string, owners: ListOwner[]): SQL => {
  const words = typed.map((word) => plainReferenceSearched(word)?.toLowerCase() ?? word);
  const plain = words.filter((_, i) => !references[i]?.length);
  const named = words.flatMap((word, i) => {
    const refs = references[i];
    return refs?.length ? [or(sql`${searchedText(today, owners)} LIKE ${`%${word}%`}`, inArray(PLAIN_NUMBER, refs.map(plainSalesReference)))!] : [];
  });
  return and(plain.length ? sql`${searchedText(today, owners)} LIKE ALL (${textArray(plain.map((word) => `%${word}%`))})` : undefined, ...named)!;
};

// A column's text as the list shows it, for "Filter by column": dates as DD.MM.YYYY, the sent date
// on the day in Prague. A cargo readiness that is no date counts as empty, as the list shows it.
const COLUMN_TEXT: Record<QuoteFilterColumn, SQL> = {
  reference: sql`${quoteTable.quoteNumber}`,
  customer: sql`${quoteTable.data}->>'customerName'`,
  // Port of Loading and Port of Discharge as the list shows them: the port, else the quote's Origin or Destination.
  origin: sql`btrim(coalesce(nullif(${quoteTable.data}->>'pol', ''), ${quoteTable.data}->>'origin'))`,
  destination: sql`btrim(coalesce(nullif(${quoteTable.data}->>'pod', ''), ${quoteTable.data}->>'destination'))`,
  validity: sql`to_char(${quoteTable.validUntil}, 'DD.MM.YYYY')`,
  shipment: sql`${quoteTable.shipmentJobNumber}`,
  incoterm: sql`${quoteTable.data}->>'incoterm'`,
  // Rearranged as text, not cast: a stored "2026-02-30" must not fail the whole list.
  cargoReady: sql`CASE WHEN ${quoteTable.data}->>'readyDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN concat_ws('.', substr(${quoteTable.data}->>'readyDate', 9, 2), substr(${quoteTable.data}->>'readyDate', 6, 2), substr(${quoteTable.data}->>'readyDate', 1, 4)) END`,
  commodity: sql`${quoteTable.data}->>'commodity'`,
  method: sql`${quoteTable.data}->>'method'`,
  shippingTerms: sql`${quoteTable.data}->>'shippingTerms'`,
  sent: sql`to_char(${quoteTable.sentAt} AT TIME ZONE ${BUSINESS_TZ}::text, 'DD.MM.YYYY')`,
};

// A column filter as SQL: the column's folded text contains the value, or on an exact column is it.
// A "shipment" filter also keeps the quotes named by any of their shipments whose job number has it.
const columnMatches = (f: QuoteColumnFilter): SQL => {
  const text = foldSql(sql`coalesce(${COLUMN_TEXT[f.key]}, '')`);
  const matches = f.exact ? sql`btrim(${text}) = ${f.value}` : sql`${text} LIKE ${`%${f.value}%`}`;
  // The shipments' copies of a reference may be from before its letters changed: compared without them.
  return f.references?.length ? or(matches, inArray(PLAIN_NUMBER, f.references.map(plainSalesReference)))! : matches;
};

// What a list can be sorted by, and what each sort orders by: the whole of it - nothing a caller
// sends ever becomes SQL, and a sort that is not listed here means the newest first. A text that
// is empty counts as missing, and what is missing comes last in both directions. Status and owner
// are the ones shown.
const sortKey = (sortBy: string, today: string, owners: ListOwner[]): SQL | PgColumn => {
  const keys: Record<string, SQL | PgColumn> = {
    createdAt: quoteTable.createdAt,
    updatedAt: quoteTable.updatedAt,
    // By number, not by the letters of the Freight Mode: QCZAIR20261109002 after QCZLCL20261109001.
    quoteNumber: PLAIN_NUMBER,
    customer: sql`nullif(btrim(${quoteTable.data}->>'customerName'), '')`,
    status: shownStatus(today),
    owner: shownOwner(owners),
    sentAt: quoteTable.sentAt,
    validUntil: quoteTable.validUntil,
    decidedAt: quoteTable.decidedAt,
    lastContactAt: lastContact,
  };
  return Object.hasOwn(keys, sortBy) ? keys[sortBy] : keys.createdAt;
};

/** Which sales quotes a list holds. Every part narrows it; none of them = all of the company's. */
export interface SalesQuoteFilter {
  /** Statuses as shown: "expired" finds the Quoted and Feedback quotes whose validity has passed, "quoted" no longer does. */
  statuses?: string[];
  serviceType?: string;
  direction?: string;
  /** Created on these business days (YYYY-MM-DD), either end open. */
  createdFrom?: string;
  createdTo?: string;
  /** Won or lost on these business days. */
  decidedFrom?: string;
  decidedTo?: string;
  /** Valid until these days (YYYY-MM-DD), either end open; a quote with no validity is left out. */
  validFrom?: string;
  validTo?: string;
  /** The user the quotes belong to; null = the quotes that belong to no user. */
  ownerUserId?: string | null;
  customerId?: string;
  /** Only the quotes a follow-up is due on. */
  followUpDue?: boolean;
  /** A base reference: that quote and its variants (-2, -3, ...). */
  family?: string;
  /** Only the quotes a shipment names (true), or only those none does (false). */
  hasShipment?: boolean;
  /** Words that all have to occur in the quote's searched text, as searchTokens makes them. */
  search?: string[];
  /**
   * Per word of `search` (same index): the quotes named by a shipment whose job number contains
   * that word, as the shipments service answered. A quote keeps only its first shipment's job
   * number, so a search by a later one's finds the quote through these (SAL#4).
   */
  searchReferences?: string[][];
  /** "Filter by column" rows, every one kept (quoteColumnFilters.utils). */
  columns?: QuoteColumnFilter[];
}

/**
 * Which part of a list, and in which order. With `afterId` the rows are those with a greater id,
 * in the order of their ids, and offset and sort do not apply: the way to load everything. A
 * quote created or deleted meanwhile can then neither make a page skip a row nor repeat one.
 */
export interface SalesQuotePage {
  limit: number;
  offset: number;
  /** createdAt, updatedAt, quoteNumber, customer, status, owner, sentAt, validUntil, decidedAt or lastContactAt; anything else is createdAt. */
  sortBy: string;
  sortDirection: "asc" | "desc";
  afterId?: string;
}

// How often an allocation is tried again after losing its reference to somebody else.
const MAX_REFERENCE_RETRIES = 3;

// Rows that the query itself restricts to sales quotes (status filled), checked rather than cast:
// a row without a status here would be a bug in the query, not data to hand on.
function salesRows(rows: QuoteRecord[]): SalesQuoteRecord[] {
  return rows.map((row) => {
    if (!isSalesRow(row)) throw new Error(`quote ${row.quoteNumber} has no lifecycle status`);
    return row;
  });
}

/** What the company's live sales quotes say about one customer. */
export interface CustomerQuoteFactsRow {
  customerId: string;
  /** How many of the customer's quotes went out. */
  sentQuotes: number;
  /** How many of those have no sent date. */
  sentQuotesWithoutDate: number;
  /** When the first of them went out; for one without a sent date, when it was created. Null when none went out. */
  firstSentAt: Date | null;
  /** Whether that moment is a recorded sending, not a creation date standing in for one. */
  firstSentAtKnown: boolean;
  /** The last write of any of the customer's quotes. */
  lastActivityAt: Date;
}

/** An open quote of a customer, with what its value is worked out from. */
export interface CustomerOpenQuoteRow {
  customerId: string;
  quoteNumber: string;
  status: string;
  validUntil: string | null;
  /** The quote's currency as its document stores it; "" when it stores none. */
  currency: string;
  /** data.fx: the ČNB rates stored when the quote was sent; null for a draft. */
  fx: StoredFx | null;
  /** data.rates (legacy weekly-sheet rates) and data.sellingLines, as stored. */
  rates: unknown;
  sellingLines: unknown;
}

/** A transaction of the quotes database. */
export type QuoteTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The row a new sales quote is stored as: its document together with its lifecycle columns. */
export type NewSalesQuote = Omit<NewQuoteRecord, "companyId" | "quoteNumber"> & { status: string };

/** The version a save is based on: the version of the document. */
export type SavedVersion = { dataVersion: number };

/** What a lifecycle action writes. */
export interface LifecycleWrite {
  /** The lifecycle facts after the action. */
  state: LifecycleState;
  /** Its history lines; none when it leaves no trace (a validity set before the first sending). */
  entries: TimelineEntry[];
  /**
   * Document keys the action stores besides the lifecycle - the rates taken when a quote is
   * sent (or null when they are dropped), the lines and pricing a quote is priced with from the
   * trucking tariffs, a margin approval. Writing them makes a new version of the document.
   */
  document?: { fx?: StoredFx | null } & Record<string, unknown>;
  /** Document keys the action removes (a margin approval a new pricing makes void). Only together with `document`. */
  drop?: string[];
  /** Set by the action that deletes the quote: who deletes it, and when. */
  deleted?: { by: string; at: Date };
  /**
   * Keys only the server writes (PROTECTED_KEYS) that the editor never sends: stored without a
   * new version of the document, so a quote open in an editor is not disturbed (the warehouse
   * inquiry and its answer).
   */
  serverKeys?: Record<string, unknown>;
}

class SalesQuoteRepository extends TenantRepository<typeof quoteTable> {
  constructor() {
    super(db, quoteTable, "quote");
  }

  // How many times this process adopted quotes of a company (adoptPending, loadLive). It says
  // nothing about the quotes: it is the sign, for whoever remembers what it has seen of the
  // company's adopted quotes (the owner matching), that there may be some it has not.
  private readonly adoptionsMade = new Map<string, number>();

  /** A number that grows whenever this process adopts quotes of the company. */
  adoptions(companyId: string): number {
    return this.adoptionsMade.get(companyId) ?? 0;
  }

  /**
   * Fills the lifecycle columns of the company's sales quotes that were never adopted - written
   * by code from before the server owned the lifecycle - and returns how many there were.
   * Normally none: quote_unadopted_idx holds exactly these rows, so asking is an index probe.
   */
  async adoptPending(companyId: string): Promise<number> {
    const result = await db.execute<{ adopted: number }>(sql`select quote_adopt_lifecycle(${companyId}::uuid, false) as adopted`);
    const adopted = result.rows[0]?.adopted ?? 0;
    if (adopted) this.countAdoption(companyId);
    return adopted;
  }

  /**
   * A live quote by its reference, sales quote or not, with its columns in step with its
   * document: a row that needs it is adopted from the document first and read again, so nothing
   * is decided - not even whether it is a sales quote - on columns older code left behind. An
   * adoption is counted (adoptions).
   * With `lock` the row is locked for that transaction (SELECT ... FOR UPDATE).
   */
  async loadLive(companyId: string, quoteNumber: string, options: { lock?: QuoteTransaction } = {}): Promise<QuoteRecord | null> {
    const run = options.lock ?? db;
    const find = async () => {
      const query = run
        .select({ row: quoteTable, needsAdoption })
        .from(quoteTable)
        // By its reference as given, or the same number with other letters (a page or a copy that
        // still holds the reference from before a change of Freight Mode); the exact one first.
        .where(and(
          eq(quoteTable.companyId, companyId),
          or(eq(quoteTable.quoteNumber, quoteNumber), sql`${PLAIN_NUMBER} = ${plainSalesReference(quoteNumber)}`),
          isNull(quoteTable.deletedAt),
        ))
        .orderBy(sql`${quoteTable.quoteNumber} = ${quoteNumber} DESC`)
        .limit(1);
      const [found] = await (options.lock ? query.for("update") : query);
      return found ?? null;
    };

    let found = await find();
    if (found?.needsAdoption) {
      await run.execute(sql`select quote_adopt_lifecycle(${companyId}::uuid, true, ${found.row.id}::uuid)`);
      this.countAdoption(companyId);
      found = await find();
    }
    return found?.row ?? null;
  }

  /** A live sales quote by its reference; null when it is missing, deleted or a row of the old quotes module. */
  async loadSales(companyId: string, quoteNumber: string, options: { lock?: QuoteTransaction } = {}): Promise<SalesQuoteRecord | null> {
    const row = await this.loadLive(companyId, quoteNumber, options);
    return row && isSalesRow(row) ? row : null;
  }

  /**
   * The live quote a revision replaced, by the revision's number: a Replaced quote whose document
   * names it (replacedBy, compared without the Freight Mode letters). Null when there is none.
   * Read in `reader`: the transaction that holds the revision locked, or none for a screen.
   */
  async liveReplacedBy(companyId: string, revisionNumber: string, reader: QuoteTransaction | typeof db = db): Promise<string | null> {
    const [row] = await reader
      .select({ quoteNumber: quoteTable.quoteNumber })
      .from(quoteTable)
      .where(and(
        eq(quoteTable.companyId, companyId),
        isNull(quoteTable.deletedAt),
        eq(quoteTable.status, "replaced"),
        sql`${plainNumber(sql`${quoteTable.data} ->> 'replacedBy'`)} = ${plainSalesReference(revisionNumber)}`,
      ))
      .limit(1);
    return row?.quoteNumber ?? null;
  }

  /**
   * The live quotes that follow on from these: a variant (-2, -3), a revision (-R1) or a revision of
   * a variant, numbered from one of them. By each of `quoteNumbers` that has one, the number of its
   * first follow-up. Compared without the letters of a Freight Mode, as references are.
   */
  async liveFollowUps(companyId: string, quoteNumbers: string[], reader: QuoteTransaction | typeof db = db): Promise<Map<string, string>> {
    const originals = [...new Set(quoteNumbers.map((n) => plainSalesReference(n)))];
    const found = new Map<string, string>();
    if (!originals.length) return found;
    const rows = await reader
      .select({ quoteNumber: quoteTable.quoteNumber, plain: PLAIN_NUMBER })
      .from(quoteTable)
      .where(and(
        eq(quoteTable.companyId, companyId),
        isNull(quoteTable.deletedAt),
        isSalesQuote,
        or(...originals.map((plain) => startsWithSql(PLAIN_NUMBER, `${plain}-`))),
      ))
      .orderBy(asc(PLAIN_NUMBER));
    for (const quoteNumber of quoteNumbers) {
      const prefix = `${plainSalesReference(quoteNumber)}-`;
      const first = rows.find((r) => r.plain.startsWith(prefix));
      if (first) found.set(quoteNumber, first.quoteNumber);
    }
    return found;
  }

  /**
   * Runs `change` on a live sales quote while nobody else can write its lifecycle: in one
   * transaction, after locking the row. `change` gets the quote as stored at that moment and
   * the transaction to write it with (writeLifecycle); what it returns is returned, and an error
   * it throws leaves the quote untouched. Null, without calling it, when there is no such quote.
   */
  async withLockedQuote<T>(
    companyId: string,
    quoteNumber: string,
    change: (quote: SalesQuoteRecord, tx: QuoteTransaction) => Promise<T>,
  ): Promise<T | null> {
    const adoptions = this.adoptions(companyId);
    const result = await db.transaction(async (tx) => {
      const quote = await this.loadSales(companyId, quoteNumber, { lock: tx });
      return quote ? change(quote, tx) : null;
    });
    // A quote the load had to adopt was counted while only this transaction could see it: whoever
    // looked for adopted quotes meanwhile found none. Now that it is committed it counts again.
    // (So does an adoption somebody else made meanwhile; once too often costs one more look.)
    if (this.adoptions(companyId) !== adoptions) this.countAdoption(companyId);
    return result;
  }

  /**
   * THE ONLY WRITER of a quote's lifecycle. `quote` is the row as locked by withLockedQuote. One
   * statement sets the columns - the truth - and restates their mirror in the document, so the
   * two can never disagree: the whole mirror is written anew each time (mirrorOf), history lines
   * are appended, and a legacy value the columns could not take is set aside before its key
   * goes (legacyUnreadable). Every JSON operand is guarded, so the statement itself cannot turn
   * the document or the history into NULL - not for a document that is no object, a history
   * that is no list, or a parameter that arrives empty. The document version moves only when
   * the action also writes a document key. A quote is deleted through this write as well
   * (`deleted`): the statement that adds its last history line stamps the row as deleted, with
   * who did it and when.
   */
  async writeLifecycle(tx: QuoteTransaction, quote: SalesQuoteRecord, write: LifecycleWrite): Promise<SalesQuoteRecord> {
    const { state } = write;
    const mirror = mirrorOf(state);
    const stored = isPlainObject(quote.data) ? quote.data : {};
    // The quote as the action read it. Not the row itself: an adopted label can end in a space
    // no state has (stateOf), and that alone is not a new owner.
    const before = stateOf(quote);
    const set = { ...mirror.set, ...legacyUnreadable(before, stored), ...write.serverKeys, ...write.document };
    const now = new Date();
    // An owner chosen by hand is never matched to a user by its text afterwards.
    const ownerChanged = state.ownerUserId !== before.ownerUserId || state.ownerLabel !== before.ownerLabel;

    const written = await tx
      .update(quoteTable)
      .set({
        ...columnsOf(state),
        ...(ownerChanged && !quote.ownerMatchCheckedAt ? { ownerMatchCheckedAt: now } : {}),
        ...(write.deleted ? { deletedAt: write.deleted.at, deletedBy: write.deleted.by } : {}),
        updatedAt: now,
        dataVersion: sql`${quoteTable.dataVersion} + ${write.document ? 1 : 0}`,
        data: sql`((CASE WHEN jsonb_typeof(${quoteTable.data}) = 'object' THEN ${quoteTable.data} ELSE '{}'::jsonb END) - ${textArray([...mirror.remove, ...(write.drop ?? [])])})
          || coalesce(${JSON.stringify(set)}::jsonb, '{}'::jsonb)
          ${withHistory(write.entries)}`,
      })
      .where(and(eq(quoteTable.id, quote.id), eq(quoteTable.companyId, quote.companyId)))
      .returning();
    const [row] = salesRows(written);
    if (!row) throw new Error(`quote ${quote.quoteNumber} was not written`);
    return row;
  }

  /**
   * A save of the document of a live sales quote, in ONE statement: the version check is part of
   * it, so nothing can slip in between the check and the write. The keys in `carry` are taken
   * from the stored document, whatever the incoming one says - the lifecycle keys always, so a
   * save can neither change nor lose them. `statuses`: written only while the quote still has one
   * of them - or, with `wonRevision`, is the revision of a Won quote (the overnight tariff check, for
   * a quote whose prices are open). Null when nothing was written: the quote is not that version any
   * more, not in such a status, or not there.
   */
  async saveDocument(
    companyId: string,
    quoteNumber: string,
    save: { data: Record<string, unknown>; carry: string[] },
    expected: SavedVersion,
    {
      statuses,
      wonRevision = false,
      keepVersion = false,
      entries = [],
    }: {
      statuses?: readonly string[];
      wonRevision?: boolean;
      /** A write nobody needs to see at once (the overnight note of a tariff's last valid day): the version and the time of the last change stay (mock council S2-6). */
      keepVersion?: boolean;
      /** Lines the quote's history gets with this save (a new tariff rate approved in the editor) */
      entries?: readonly TimelineEntry[];
    } = {},
  ): Promise<SalesQuoteRecord | null> {
    const carry = textArray(save.carry);
    const live = this.liveSalesQuote(companyId, quoteNumber, expected);
    const saved = await db
      .update(quoteTable)
      .set({
        data: sql`(${JSON.stringify(save.data)}::jsonb - ${carry})
          || coalesce((SELECT jsonb_object_agg(e.key, e.value)
              FROM jsonb_each(CASE WHEN jsonb_typeof(${quoteTable.data}) = 'object' THEN ${quoteTable.data} ELSE '{}'::jsonb END) e
              WHERE e.key = ANY(${carry})), '{}'::jsonb)${entries.length ? withHistory(entries) : sql``}`,
        ...(keepVersion ? {} : { dataVersion: sql`${quoteTable.dataVersion} + 1`, updatedAt: new Date() }),
      })
      .where(statuses ? and(live, inStatuses(statuses, wonRevision)) : live)
      .returning();
    return salesRows(saved)[0] ?? null;
  }

  /**
   * A part of the company's live sales quotes that match a filter, and how many match in all.
   * The count is of the filter alone - not of what is left after `afterId` - so it stays the
   * same while a caller walks through the list. `owners`: the company's users, whom the owner of
   * a quote is shown, sorted and searched by; none when they could not be read.
   */
  async list(
    companyId: string,
    filter: SalesQuoteFilter,
    page: SalesQuotePage,
    moment: ListMoment,
    owners: ListOwner[] = [],
  ): Promise<{ rows: SalesQuoteRecord[]; total: number }> {
    const where = this.matching(companyId, filter, moment, owners);
    const order = page.sortDirection === "asc" ? asc : desc;
    const rows = page.afterId
      ? db
          .select()
          .from(quoteTable)
          .where(and(where, gt(quoteTable.id, page.afterId)))
          .orderBy(asc(quoteTable.id))
          .limit(page.limit)
      : db
          .select()
          .from(quoteTable)
          .where(where)
          // The id settles the order of quotes that are equal in what they are sorted by: pages do not overlap.
          .orderBy(sql`${order(sortKey(page.sortBy, moment.today, owners))} nulls last`, order(quoteTable.id))
          .limit(page.limit)
          .offset(page.offset);
    const [found, [{ value: total }]] = await Promise.all([rows, db.select({ value: count() }).from(quoteTable).where(where)]);
    return { rows: salesRows(found), total: Number(total) };
  }

  /**
   * The shipment each of the company's live sales quotes is linked to; quotes without a link are
   * not listed. For the shipments service, which compares it with the shipments that name a quote.
   */
  async shipmentLinks(companyId: string): Promise<{ quoteNumber: string; shipmentId: string }[]> {
    const rows = await db
      .select({ quoteNumber: quoteTable.quoteNumber, shipmentId: quoteTable.shipmentId })
      .from(quoteTable)
      .where(and(eq(quoteTable.companyId, companyId), isNull(quoteTable.deletedAt), isSalesQuote, isNotNull(quoteTable.shipmentId)));
    return rows.flatMap((r) => (r.shipmentId ? [{ quoteNumber: r.quoteNumber, shipmentId: r.shipmentId }] : []));
  }

  /**
   * For the overnight check: every company's live quotes not yet sent, and revisions of Won quotes,
   * with a line priced from a tariff, a page at a time by id (after `afterId`). Only which quotes they are - each is read again
   * whole when its turn comes.
   */
  async unsentWithTariffLines(afterId: string | null, limit: number): Promise<{ id: string; companyId: string; quoteNumber: string }[]> {
    return db
      .select({ id: quoteTable.id, companyId: quoteTable.companyId, quoteNumber: quoteTable.quoteNumber })
      .from(quoteTable)
      .where(
        and(
          isNull(quoteTable.deletedAt),
          inStatuses(TARIFF_CHECK_STATUSES, true),
          sql`${quoteTable.data}::text LIKE '%"tariffRef"%'`,
          afterId ? gt(quoteTable.id, afterId) : undefined,
        ),
      )
      .orderBy(asc(quoteTable.id))
      .limit(limit);
  }

  /**
   * How many of the company's live sales quotes that are still open - not won, lost or replaced
   * by a revision - were road-priced (the document's roadPricing) with one of these trucking
   * tariff versions, on the sell or the buy side.
   */
  async countOpenByTariffVersions(companyId: string, versionIds: string[]): Promise<number> {
    if (!versionIds.length) return 0;
    const ids = textArray(versionIds);
    const [{ value }] = await db
      .select({ value: count() })
      .from(quoteTable)
      .where(
        and(
          eq(quoteTable.companyId, companyId),
          isNull(quoteTable.deletedAt),
          isSalesQuote,
          sql`${quoteTable.status} NOT IN ('won', 'lost', 'replaced')`,
          sql`(${quoteTable.data}->'roadPricing'->'sell'->>'tariffVersionId' = ANY(${ids}) OR ${quoteTable.data}->'roadPricing'->'buy'->>'tariffVersionId' = ANY(${ids}))`,
        ),
      );
    return Number(value);
  }

  /**
   * What the company's live sales quotes say about each customer they are for - the customer is
   * the document's customerId, which the column customer_id follows: how many went out, when the
   * first did, and when any of them was last written. Sent quotes that name no customer record
   * can place nobody and are only counted.
   */
  async customerFacts(companyId: string): Promise<{ customers: CustomerQuoteFactsRow[]; quotesWithoutCustomer: number }> {
    const live = and(eq(quoteTable.companyId, companyId), isNull(quoteTable.deletedAt), isSalesQuote);
    // A quote without a sent date counts from its creation: it cannot have gone out before.
    const firstSent = sql`min(coalesce(${quoteTable.firstSentAt}, ${quoteTable.createdAt})) filter (where ${wasSent})`;
    const [customers, [{ value }]] = await Promise.all([
      db
        .select({
          customerId: quoteTable.customerId,
          sentQuotes: sql`count(*) filter (where ${wasSent})`.mapWith(Number),
          sentQuotesWithoutDate: sql`count(*) filter (where ${wasSent} and ${quoteTable.firstSentAt} is null)`.mapWith(Number),
          firstSentAt: firstSent.mapWith(quoteTable.createdAt),
          // The earliest recorded sending is the earliest moment of all: no undated quote was
          // created before it.
          firstSentAtKnown: sql<boolean>`coalesce(min(${quoteTable.firstSentAt}) <= ${firstSent}, false)`,
          lastActivityAt: sql`max(${quoteTable.updatedAt})`.mapWith(quoteTable.updatedAt),
        })
        .from(quoteTable)
        .where(and(live, isNotNull(quoteTable.customerId)))
        .groupBy(quoteTable.customerId),
      db
        .select({ value: count() })
        .from(quoteTable)
        .where(and(live, isNull(quoteTable.customerId), wasSent)),
    ]);
    return {
      customers: customers.flatMap((c) => (c.customerId ? [{ ...c, customerId: c.customerId }] : [])),
      quotesWithoutCustomer: Number(value),
    };
  }

  /**
   * The company's live sales quotes that are still open - not decided and, as shown on `today`,
   * not expired - and are for a customer record, the newest first. Of the document only what a
   * quote's value is worked out from is read: its currency, its stored rates, its selling lines.
   */
  async openCustomerQuotes(companyId: string, today: string): Promise<CustomerOpenQuoteRow[]> {
    const rows = await db
      .select({
        customerId: quoteTable.customerId,
        quoteNumber: quoteTable.quoteNumber,
        status: quoteTable.status,
        validUntil: quoteTable.validUntil,
        currency: sql<string>`coalesce(${quoteTable.data}->>'currency', '')`,
        // A document's fx is the server's alone (lib/quoteFx), so it is StoredFx or absent.
        fx: sql<StoredFx | null>`${quoteTable.data}->'fx'`,
        rates: sql<unknown>`${quoteTable.data}->'rates'`,
        sellingLines: sql<unknown>`${quoteTable.data}->'sellingLines'`,
      })
      .from(quoteTable)
      .where(
        and(
          eq(quoteTable.companyId, companyId),
          isNull(quoteTable.deletedAt),
          isSalesQuote,
          isNotNull(quoteTable.customerId),
          inArray(shownStatus(today), [...OPEN]),
        ),
      )
      .orderBy(desc(quoteTable.createdAt), desc(quoteTable.id));
    return rows.flatMap((r) => (r.customerId && r.status ? [{ ...r, customerId: r.customerId, status: r.status, fx: r.fx ?? null }] : []));
  }

  /**
   * How many of the customer's live sales quotes are still in play as shown on `today` - not won,
   * lost, replaced or expired (OPEN): the ones that keep the customer from being deleted.
   */
  async countOpenOfCustomer(companyId: string, customerId: string, today: string): Promise<number> {
    const [{ value }] = await db
      .select({ value: count() })
      .from(quoteTable)
      .where(
        and(
          eq(quoteTable.companyId, companyId),
          isNull(quoteTable.deletedAt),
          isSalesQuote,
          eq(quoteTable.customerId, customerId),
          inArray(shownStatus(today), [...OPEN]),
        ),
      );
    return Number(value);
  }

  /**
   * The quotes the Sales managers' cockpit judges (Council Outlay 6): open ones as shown on
   * `today`; Won ones with no shipment yet, or decided since `wonSince`; ones shown Expired whose
   * validity ended on `expiredSince` or later; Won or Lost ones decided since `decidedSince`
   * (the month's counts); the revisions of Won quotes changed since `wonSince` (they keep the
   * decision and the shipment of the deal, however old); and every quote a margin question waits
   * on. At most `limit`, the newest first; `capped` says more matched.
   */
  async managersRows(
    companyId: string,
    moment: { today: string; expiredSince: string; wonSince: string; decidedSince: string },
    limit: number,
  ): Promise<{ rows: SalesQuoteRecord[]; capped: boolean }> {
    const shown = shownStatus(moment.today);
    const found = await db
      .select()
      .from(quoteTable)
      .where(
        and(
          eq(quoteTable.companyId, companyId),
          isNull(quoteTable.deletedAt),
          isSalesQuote,
          or(
            inArray(shown, [...OPEN]),
            and(eq(quoteTable.status, "won"), or(isNull(quoteTable.shipmentId), onBusinessDays(quoteTable.decidedAt, moment.wonSince))),
            and(sql`${shown} = 'expired'`, gte(quoteTable.validUntil, moment.expiredSince)),
            and(inArray(quoteTable.status, ["won", "lost"]), onBusinessDays(quoteTable.decidedAt, moment.decidedSince)),
            and(eq(quoteTable.status, "won"), sql`${quoteTable.data}->>'wonRevisionOf' IS NOT NULL`, onBusinessDays(quoteTable.updatedAt, moment.wonSince)),
            inArray(
              quoteTable.id,
              db
                .select({ id: quoteInquiryTable.quoteId })
                .from(quoteInquiryTable)
                .where(and(eq(quoteInquiryTable.companyId, companyId), eq(quoteInquiryTable.kind, "margin"), eq(quoteInquiryTable.status, "pending"), isNull(quoteInquiryTable.deletedAt))),
            ),
          ),
        ),
      )
      .orderBy(desc(quoteTable.createdAt), desc(quoteTable.id))
      .limit(limit + 1);
    return { rows: salesRows(found.slice(0, limit)), capped: found.length > limit };
  }

  /**
   * The team's figures since `since`, for the Sales managers' cockpit: quotes Won and Lost (decided
   * since), quotes first sent since and the median hours from creation to that first sending, and
   * the Lost ones by reason. A quote and its revisions are one business case (mock test SA30-3750): a
   * revision (-R1) is only made of a quote that went out, or is the deal's own of a Won one, so its
   * sending is not a first one.
   */
  async teamFacts(companyId: string, since: Date): Promise<{ won: number; lost: number; sent: number; medianHoursToFirstSent: number | null; lostReasons: { reason: string; count: number }[] }> {
    const live = and(eq(quoteTable.companyId, companyId), isNull(quoteTable.deletedAt), isSalesQuote);
    const at = since.toISOString();
    const isRevision = sql`${quoteTable.quoteNumber} ~ ${REVISION_SUFFIX}`;
    const [[totals], reasons] = await Promise.all([
      db
        .select({
          won: sql<number>`count(*) FILTER (WHERE ${quoteTable.status} = 'won' AND ${quoteTable.decidedAt} >= ${at}::timestamptz)::int`,
          lost: sql<number>`count(*) FILTER (WHERE ${quoteTable.status} = 'lost' AND ${quoteTable.decidedAt} >= ${at}::timestamptz)::int`,
          sent: sql<number>`count(*) FILTER (WHERE ${quoteTable.firstSentAt} >= ${at}::timestamptz AND NOT ${isRevision})::int`,
          median: sql<number | null>`percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM ${quoteTable.firstSentAt} - ${quoteTable.createdAt}) / 3600) FILTER (WHERE ${quoteTable.firstSentAt} >= ${at}::timestamptz AND NOT ${isRevision} AND ${quoteTable.firstSentAt} >= ${quoteTable.createdAt})`,
        })
        .from(quoteTable)
        .where(live),
      db
        .select({ reason: sql<string>`coalesce(${quoteTable.lostReason}, '')`, count: sql<number>`count(*)::int` })
        .from(quoteTable)
        .where(and(live, eq(quoteTable.status, "lost"), sql`${quoteTable.decidedAt} >= ${at}::timestamptz`))
        .groupBy(sql`coalesce(${quoteTable.lostReason}, '')`),
    ]);
    const median = totals?.median;
    return {
      won: totals?.won ?? 0,
      lost: totals?.lost ?? 0,
      sent: totals?.sent ?? 0,
      medianHoursToFirstSent: median === null || median === undefined ? null : Math.round(Number(median) * 10) / 10,
      lostReasons: reasons.map((r) => ({ reason: r.reason, count: Number(r.count) })),
    };
  }

  /** The histories of the live quotes changed since `since` that tell of a margin approval (managersFacts.utils directApprovals reads them). */
  async marginApprovalHistories(companyId: string, since: Date): Promise<{ id: string; timeline: unknown }[]> {
    return db
      .select({ id: quoteTable.id, timeline: sql<unknown>`${quoteTable.data}->'timeline'` })
      .from(quoteTable)
      .where(
        and(
          eq(quoteTable.companyId, companyId),
          isNull(quoteTable.deletedAt),
          isSalesQuote,
          gte(quoteTable.updatedAt, since),
          sql`${quoteTable.data} @> '{"timeline":[{"kind":"margin_approval"}]}'::jsonb`,
        ),
      );
  }

  /** The owner texts of the company's sales quotes that nobody compared with the users yet. */
  async unexaminedOwnerLabels(companyId: string): Promise<string[]> {
    const rows = await db.selectDistinct({ ownerLabel: quoteTable.ownerLabel }).from(quoteTable).where(this.unexaminedOwner(companyId));
    return rows.map((r) => r.ownerLabel);
  }

  /**
   * Records that an owner text was compared with the users: the quotes that carry it get the
   * user it names - nobody when it fits none or several - and are never examined again. A quote
   * that gets a user has its owner restated as that user's e-mail (`owner.label`), the column
   * and its mirror in the document together, as relabelOwner does; a text that fits nobody stays
   * as it is. Nothing else is written - not updatedAt, not the version - so a page that has such
   * a quote open keeps saving. Returns the ids of the quotes that got a user.
   */
  async recordOwnerMatch(companyId: string, ownerLabel: string, owner: { userId: string; label: string } | null): Promise<string[]> {
    const rows = await db
      .update(quoteTable)
      .set({
        ownerUserId: owner?.userId ?? null,
        ownerMatchCheckedAt: new Date(),
        ...(owner?.label ? { ownerLabel: owner.label, data: withSalesOwner(owner.label) } : {}),
      })
      .where(and(this.unexaminedOwner(companyId), eq(quoteTable.ownerLabel, ownerLabel)))
      .returning({ id: quoteTable.id });
    return owner ? rows.map((r) => r.id) : [];
  }

  /**
   * Restates the owner of the company's live sales quotes that belong to `ownerUserId` as
   * `label` (that user's e-mail): the column and its mirror in the document (data.salesOwner)
   * in one statement, so the two never disagree and the quote is not taken for one to adopt
   * again. As with recordOwnerMatch nothing else is written - not updatedAt, not the version -
   * so a page that has such a quote open keeps saving (the mirror is a key only the server
   * writes). Returns the ids of the quotes changed.
   */
  async relabelOwner(companyId: string, ownerUserId: string, label: string): Promise<string[]> {
    const rows = await db
      .update(quoteTable)
      .set({ ownerLabel: label, data: withSalesOwner(label) })
      .where(
        and(
          eq(quoteTable.companyId, companyId),
          isNull(quoteTable.deletedAt),
          isSalesQuote,
          eq(quoteTable.ownerUserId, ownerUserId),
          or(
            sql`${quoteTable.ownerLabel} IS DISTINCT FROM ${label}`,
            sql`(${documentIsObject} AND ${quoteTable.data}->>'salesOwner' IS DISTINCT FROM ${label})`,
          ),
        ),
      )
      .returning({ id: quoteTable.id });
    return rows.map((r) => r.id);
  }

  /**
   * The owners of the company's live sales quotes: for each owner user (null = none) and label,
   * how many quotes have it. Quotes without either are left out.
   */
  async ownerCounts(companyId: string): Promise<{ ownerUserId: string | null; ownerLabel: string; count: number }[]> {
    const rows = await db
      .select({ ownerUserId: quoteTable.ownerUserId, ownerLabel: quoteTable.ownerLabel, count: count() })
      .from(quoteTable)
      .where(
        and(
          eq(quoteTable.companyId, companyId),
          isNull(quoteTable.deletedAt),
          isSalesQuote,
          or(isNotNull(quoteTable.ownerUserId), sql`${quoteTable.ownerLabel} <> ''`),
        ),
      )
      .groupBy(quoteTable.ownerUserId, quoteTable.ownerLabel);
    return rows.map((r) => ({ ...r, count: Number(r.count) }));
  }

  /**
   * Runs `body` in a transaction while nobody else can choose a reference: it gets every
   * reference of the company that starts with `prefix` - deleted quotes included, so a reference
   * is never reused - and inserts under the one it picks (insertQuote). An advisory lock keeps
   * two parallel calls from picking the same reference. Code that does not take the lock can
   * still get there first: the unique index then refuses the insert and the whole of `body` is
   * run again, with the references as they are by then.
   */
  private async withReferences<T>(companyId: string, prefix: string, body: (tx: QuoteTransaction, existing: string[]) => Promise<T>): Promise<T> {
    for (let retries = 0; ; retries++) {
      try {
        return await db.transaction(async (tx) => {
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`quote-ref:${companyId}`}))`);
          const used = await tx
            .select({ quoteNumber: quoteTable.quoteNumber })
            .from(quoteTable)
            // Without letters: a day's numbers, a quote's variants and revisions are counted across them.
            .where(and(eq(quoteTable.companyId, companyId), startsWithSql(PLAIN_NUMBER, plainSalesReference(prefix))));
          return body(tx, used.map((r) => r.quoteNumber));
        });
      } catch (err) {
        if (!isUniqueViolation(err) || retries >= MAX_REFERENCE_RETRIES) throw err;
      }
    }
  }

  /** One sales quote inserted under `reference`: its lifecycle columns and document in one insert. */
  private async insertQuote(tx: QuoteTransaction, companyId: string, reference: string, row: NewSalesQuote): Promise<SalesQuoteRecord> {
    const inserted = await tx
      .insert(quoteTable)
      .values({ ...row, companyId, quoteNumber: reference })
      .returning();
    const [record] = salesRows(inserted);
    if (!record) throw new Error(`quote ${reference} was not inserted`);
    return record;
  }

  /**
   * Inserts a sales quote under a reference chosen while nobody else can choose one
   * (withReferences): `pick` gets the references that start with `prefix` and returns the new
   * one; `build` makes the row for it.
   */
  async createWithReference(
    companyId: string,
    prefix: string,
    pick: (existing: string[]) => string,
    build: (reference: string) => NewSalesQuote,
  ): Promise<SalesQuoteRecord> {
    return this.withReferences(companyId, prefix, async (tx, existing) => {
      const reference = pick(existing);
      return this.insertQuote(tx, companyId, reference, build(reference));
    });
  }

  /**
   * A variant of a live sales quote (Duplicate), inserted while the quote it is copied from is locked: a delete
   * of that quote at the same moment either goes first - the quote is gone, and null is returned without
   * inserting - or waits, and then finds the variant and is refused (liveFollowUps), so no copy is left without
   * its original. The reference is chosen as createWithReference chooses it.
   */
  async createVariantOf(
    companyId: string,
    quoteNumber: string,
    prefix: string,
    pick: (existing: string[]) => string,
    build: (reference: string) => NewSalesQuote,
  ): Promise<SalesQuoteRecord | null> {
    const adoptions = this.adoptions(companyId);
    const result = await this.withReferences(companyId, prefix, async (tx, existing) => {
      const source = await this.loadSales(companyId, quoteNumber, { lock: tx });
      if (!source) return null;
      const reference = pick(existing);
      return this.insertQuote(tx, companyId, reference, build(reference));
    });
    // As in withLockedQuote: an adoption made inside the transaction counts once it is committed.
    if (this.adoptions(companyId) !== adoptions) this.countAdoption(companyId);
    return result;
  }

  /**
   * A quote and the revision that replaces it, in ONE transaction: the quote is locked, `plan`
   * gets it as stored and the references that start with `prefix` (withReferences), and returns
   * the revision's reference and row and the quote's lifecycle write. Both are written or
   * neither is. Null, without calling `plan`, when there is no such quote.
   */
  async revise(
    companyId: string,
    quoteNumber: string,
    prefix: string,
    plan: (quote: SalesQuoteRecord, existing: string[]) => { reference: string; row: NewSalesQuote; write: LifecycleWrite },
    // What else moves from the quote to its revision, in the same transaction.
    carryOver?: (tx: QuoteTransaction, quote: SalesQuoteRecord, revision: SalesQuoteRecord) => Promise<void>,
  ): Promise<{ quote: SalesQuoteRecord; revision: SalesQuoteRecord } | null> {
    const adoptions = this.adoptions(companyId);
    const result = await this.withReferences(companyId, prefix, async (tx, existing) => {
      const quote = await this.loadSales(companyId, quoteNumber, { lock: tx });
      if (!quote) return null;
      const { reference, row, write } = plan(quote, existing);
      const revision = await this.insertQuote(tx, companyId, reference, row);
      if (carryOver) await carryOver(tx, quote, revision);
      return { quote: await this.writeLifecycle(tx, quote, write), revision };
    });
    // As in withLockedQuote: an adoption made inside the transaction counts once it is committed.
    if (this.adoptions(companyId) !== adoptions) this.countAdoption(companyId);
    return result;
  }

  private countAdoption(companyId: string): void {
    this.adoptionsMade.set(companyId, this.adoptions(companyId) + 1);
  }

  // The live sales quotes of a company that a filter keeps.
  private matching(companyId: string, filter: SalesQuoteFilter, moment: ListMoment, owners: ListOwner[]) {
    const { today } = moment;
    return and(
      eq(quoteTable.companyId, companyId),
      isNull(quoteTable.deletedAt),
      isSalesQuote,
      filter.statuses?.length ? inArray(shownStatus(today), filter.statuses) : undefined,
      filter.serviceType ? sql`${quoteTable.data}->>'serviceType' = ${filter.serviceType}` : undefined,
      filter.direction ? sql`${quoteTable.data}->>'direction' = ${filter.direction}` : undefined,
      onBusinessDays(quoteTable.createdAt, filter.createdFrom, filter.createdTo),
      onBusinessDays(quoteTable.decidedAt, filter.decidedFrom, filter.decidedTo),
      filter.validFrom ? sql`${quoteTable.validUntil} >= ${filter.validFrom}::date` : undefined,
      filter.validTo ? sql`${quoteTable.validUntil} <= ${filter.validTo}::date` : undefined,
      filter.ownerUserId === undefined
        ? undefined
        : filter.ownerUserId === null
          ? isNull(quoteTable.ownerUserId)
          : eq(quoteTable.ownerUserId, filter.ownerUserId),
      filter.customerId ? eq(quoteTable.customerId, filter.customerId) : undefined,
      filter.followUpDue ? followUpIsDue(moment) : undefined,
      filter.family
        ? or(
            eq(PLAIN_NUMBER, plainSalesReference(filter.family)),
            startsWithSql(PLAIN_NUMBER, `${plainSalesReference(filter.family)}-`),
          )
        : undefined,
      filter.hasShipment === undefined ? undefined : filter.hasShipment ? isNotNull(quoteTable.shipmentId) : isNull(quoteTable.shipmentId),
      // LIKE ALL: the searched text of a row is built once, then every word is looked for in it.
      filter.search?.length ? searchMatches(filter.search, filter.searchReferences ?? [], today, owners) : undefined,
      ...(filter.columns ?? []).map(columnMatches),
    );
  }

  /**
   * The company's live sales quotes whose stored status is an open one (Draft, Ready to Send,
   * Quoted, Feedback, Revised): those whose reference may still take the letters of their Freight
   * Mode. An Expired one among them is told apart by its validity (effectiveStatus).
   */
  async openQuotes(companyId: string): Promise<SalesQuoteRecord[]> {
    const rows = await db
      .select()
      .from(quoteTable)
      .where(and(eq(quoteTable.companyId, companyId), isNull(quoteTable.deletedAt), isSalesQuote, inArray(quoteTable.status, [...OPEN])));
    return salesRows(rows);
  }

  private liveSalesQuote(companyId: string, quoteNumber: string, expected: SavedVersion) {
    return and(
      eq(quoteTable.companyId, companyId),
      eq(quoteTable.quoteNumber, quoteNumber),
      isNull(quoteTable.deletedAt),
      isSalesQuote,
      eq(quoteTable.dataVersion, expected.dataVersion),
    );
  }

  private unexaminedOwner(companyId: string) {
    return and(eq(quoteTable.companyId, companyId), isSalesQuote, isNull(quoteTable.ownerUserId), isNull(quoteTable.ownerMatchCheckedAt));
  }
}

export const salesQuoteRepository = new SalesQuoteRepository();
