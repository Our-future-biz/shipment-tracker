import { createHash } from "node:crypto";
import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { trucking } from "~encore/clients";
import { addDays, businessDay } from "../../../lib/businessDate";
import { userEmailOf } from "../../../lib/companyUsers";
import type { Actor } from "../../../lib/rbac";
import { canDecideQuoteInquiry } from "../../../lib/salesPolicy";
import { isUuid } from "../../../lib/uuid";
import { normaliseBankAccount } from "../../../lib/bankAccount";
import { assertMaxChars } from "../../../lib/textLength";
import {
  allocationProblem,
  bankKeyPrefix,
  bankReferenceOf,
  bookedTooEarlyFor,
  decidableProblem,
  DECIDABLE,
  ignoreProblem,
  keyOnce,
  matchEntry,
  NOTED_DAYS,
  notedByHand,
  notedOnInvoices,
  payableFromOf,
  prepareHandPayments,
  prepareInvoices,
  refundedOf,
  RETURN_DAYS,
  returnedPaymentsOf,
  storedCandidate,
  storedEntryState,
  type EntryAllocationState,
  type MatchedCandidate,
  type NotedPayment,
  type PaymentsNow,
  type OpenInvoice,
  type PreparedInvoices,
  type PreparedPayments,
} from "../lib/bankMatch";
import { amountText } from "../lib/amountText";
import { bookedEntriesOnce, Camt053Error, parseCamt053, type CamtEntry } from "../lib/camt053";
import { BY_HAND_DAYS, matchOutgoing, namesIn, prepareDocuments, type HaulierCandidate, type HaulierMatch, type PayableDocument } from "../lib/haulierBankMatch";
import { round2 } from "../lib/invoiceCalc";
import { czIbanFromAccount } from "../lib/invoicePdf";
import { isOwed, isPrepayment } from "../lib/receivables";
import { bankStatementRepository as repo, type StatusCount } from "../repositories/bankStatement.repository";
import { invoiceProfileRepository } from "../repositories/invoiceProfile.repository";
import type { BankEntryAllocation, BankStatementEntryRecord, BankStatementRecord, NewBankStatementEntryRecord } from "../schemas/bankStatement.schema";
import { deliverInvoiceFollowups } from "./invoiceFollowups.service";
import { receivableService } from "./receivable.service";
import type {
  BankEntryCandidateItem,
  BankEntryHaulierDocument,
  BankEntryHaulierItem,
  BankEntryNotedItem,
  BankStatementCounts,
  BankStatementDetailResponse,
  BankStatementEntryItem,
  BankStatementListResponse,
  BankStatementRemoveResponse,
  BankStatementSummary,
} from "../interfaces/bankStatement";
import type { ReceivableItem } from "../interfaces/interfaces";

// Finance → Accounts Receivable → Bank statements (step 7; the owner's bank gives CAMT.053). A manager reads a
// statement file: each incoming entry is matched to the invoices it may pay (lib/bankMatch) and waits for a manager,
// who confirms it as payments (receivableService.noteAllocations, in the same transaction as the entry's change, with
// the entry's version checked) or sets it aside with a reason. Nothing is ever noted without that confirm (D11). The
// same file twice is refused; an entry read again from an overlapping file is kept once. The file is not kept: only
// what was read from it. Managers only, reading too (mock test council X6): a statement shows money out as well.
//
// Money out is matched to the haulier invoices it may have paid (Owl Council 4, step 8: payments read back, lib/
// haulierBankMatch), read from Trucking whenever a statement is opened. A manager confirms, and Trucking notes the
// payment on its invoices with the entry's id: what a haulier was paid is kept there and nowhere here. The entry stays
// noted while any document still holds its id: taking back one payment of several leaves it noted on the rest (and
// Trucking refuses another set for it until those are taken back too); once none is left, the entry is matched afresh
// by itself, and waits again if it fits. All other money out stays for the record only.

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_ENTRIES = 10_000;
/** The list says which statements hold haulier payments to decide for money out of the last so many days (booked, else valued). */
const HAULIER_LIST_DAYS = 60;
/** …and of at most so many entries of it, the newest first. */
const HAULIER_LIST_ENTRIES = 5000;
/** Entries matched before the event loop gets a turn: a long statement never holds the other companies' requests (N1). */
const MATCH_CHUNK = 200;
/** An entry may be in a statement so many times under one reference (lib/camt053 numbers the repeats). */
const REPEATS = 9;

const notThere = () => APIError.notFound("This bank statement is not there");
const entryNotThere = () => APIError.notFound("This entry is not on the statement");
const changedMeanwhile = () => APIError.aborted("This entry changed meanwhile: open the statement again to see how it is now");
const managersOnly = () => APIError.permissionDenied("Only a manager reads a bank statement, confirms its payments or sets an entry aside");
const readersOnly = () => APIError.permissionDenied("Only a manager sees the bank statements: they show every payment in and out of the account");

/** dd.mm.yyyy of a yyyy-mm-dd day. */
const czDay = (ymd: string) => `${ymd.slice(8, 10)}.${ymd.slice(5, 7)}.${ymd.slice(0, 4)}`;

// An entry booked before the first day a payment of the invoice may be noted on is not proposed for it (mock test
// council Y2): a confirm would refuse it (lib/receivables paymentProblem) - except on prepayment, or for an invoice
// issued again after a credit note, from the day of the one it replaces.
const openInvoiceOf = (r: ReceivableItem): OpenInvoice => ({
  invoiceId: r.id,
  number: r.number,
  customer: r.customer,
  jobNumber: r.jobNumber,
  leftToPay: r.leftToPay,
  currency: r.currency,
  dueDate: r.dueDate,
  version: r.version,
  payableFrom: payableFromOf({ issueDate: r.issueDate, prepayment: isPrepayment(r.paymentTerms), issuedAgainFrom: r.issuedAgainFrom ?? null }),
});

/** The day a confirm notes an entry as paid on: its booking day, else its value day. */
const paidDayOf = (e: { bookingDate: string | null; valueDate: string | null }) => e.bookingDate ?? e.valueDate ?? null;

const candidateItem = (c: MatchedCandidate): BankEntryCandidateItem => ({
  invoiceId: c.invoiceId,
  number: c.number,
  customer: c.customer,
  jobNumber: c.jobNumber,
  leftToPay: c.leftToPay,
  currency: c.currency,
  dueDate: c.dueDate,
  reasons: c.reasons,
  score: c.score,
  version: c.version,
});

/** `work` for each item, giving the event loop a turn after each MATCH_CHUNK of them. */
async function inTurns<T, R>(items: readonly T[], work: (item: T) => R): Promise<R[]> {
  const out: R[] = [];
  for (const [i, item] of items.entries()) {
    if (i && i % MATCH_CHUNK === 0) await new Promise((resolve) => setImmediate(resolve));
    out.push(work(item));
  }
  return out;
}

/** Whether the statement's account is one of the company's (Settings → Organization); null when it lists none. */
function ownAccount(account: string, own: readonly { iban: string; accountNumber: string }[]): boolean | null {
  const plain = (a: string) => normaliseBankAccount(a) ?? a.replace(/\s+/g, "").toUpperCase();
  const listed = own.flatMap((a) => [a.iban, a.accountNumber, czIbanFromAccount(a.accountNumber) ?? ""]).filter((a) => a.trim());
  return listed.length ? listed.some((a) => plain(a) === plain(account)) : null;
}

const returnedEntry = (e: BankStatementEntryRecord) => ({ ...e, amount: Number(e.amount), day: paidDayOf(e) });

const notedItem = (p: NotedPayment): BankEntryNotedItem => ({ invoiceId: p.invoiceId, number: p.number, amount: p.amount, currency: p.currency, paidOn: p.paidOn, by: p.by, from: "hand" });

/** The payments noted from the other listings of this same entry (one reference, one amount) that still stand. */
const notedFromRepeats = (e: BankStatementEntryRecord, repeats: readonly BankStatementEntryRecord[], takenBack: ReadonlySet<string>): BankEntryNotedItem[] =>
  repeats
    .filter((x) => x.id !== e.id && x.credit === e.credit && x.currency === e.currency && Number(x.amount) === Number(e.amount))
    .flatMap((x) =>
      x.allocations
        .filter((a) => !takenBack.has(a.paymentId))
        .map((a) => ({ invoiceId: a.invoiceId, number: a.number, amount: Number(a.amount), currency: x.currency, paidOn: paidDayOf(x) ?? "", by: x.decidedBy, from: "repeat" as const })),
    );

/** "A payment of 5,000.00 CZK was noted by hand on INV… (23.12.2026) already: …" */
function notedProblem(noted: readonly BankEntryNotedItem[]): string {
  const list = noted.map((n) => `${amountText(n.amount, n.currency)} on ${n.number}${n.paidOn ? ` (paid on ${czDay(n.paidOn)}${n.from === "hand" ? ", noted by hand" : ", the same entry listed again"})` : ""}`);
  return `This payment seems to be noted already: ${list.join(", ")}. Set the entry aside, or confirm that it is another payment`;
}

const sameAllocations = (allocations: readonly BankEntryAllocation[], items: { invoiceId: string; amount: number }[]) => {
  const a = allocations.map((x) => `${x.invoiceId}:${round2(x.amount).toFixed(2)}`).sort();
  const b = items.map((x) => `${x.invoiceId}:${round2(x.amount).toFixed(2)}`).sort();
  return a.length === b.length && a.every((x, i) => x === b[i]);
};

/** What waits on a statement beside its entries' own states. */
type Waiting = Pick<BankStatementCounts, "hauliersToDecide" | "hauliersTwice" | "returned" | "overpaid">;
const NOTHING_WAITS: Waiting = { hauliersToDecide: 0, hauliersTwice: 0, returned: 0, overpaid: 0 };

function countsOf(statuses: { status: string; n: number }[], entries: number, waiting: Waiting = NOTHING_WAITS): BankStatementCounts {
  const n = (status: string) => statuses.filter((x) => x.status === status).reduce((sum, x) => sum + x.n, 0);
  const own = statuses.reduce((sum, x) => sum + x.n, 0);
  const proposed = n("proposed");
  const noMatch = n("no_match");
  return {
    toDecide: proposed + noMatch,
    proposed,
    noMatch,
    confirmed: n("confirmed"),
    ignored: n("ignored"),
    notIncoming: n("not_incoming"),
    ...waiting,
    seenBefore: Math.max(0, entries - own),
  };
}

const summaryOf = (st: BankStatementRecord, counts: BankStatementCounts): BankStatementSummary => ({
  id: st.id,
  fileName: st.fileName,
  format: st.format,
  statementRef: st.statementRef,
  accountIban: st.accountIban,
  currency: st.currency,
  fromDate: st.fromDate,
  toDate: st.toDate,
  entries: st.entries,
  importedBy: st.importedBy,
  importedAt: st.createdAt.toISOString(),
  counts,
});

const haulierDocument = (d: PayableDocument, reasons: string[] = []): BankEntryHaulierDocument => ({
  id: d.id,
  number: d.invoiceNumber,
  haulier: d.haulierName,
  creditNote: d.creditNote,
  dueDate: d.dueDate,
  total: d.totalGross,
  currency: d.currency,
  reasons,
  paidOn: d.paidOn,
  paidBy: d.paidBy,
  paidFrom: d.paidFrom,
  version: d.version,
});

const haulierItem = (m: HaulierMatch): BankEntryHaulierItem => ({
  state: m.state,
  candidates: m.candidates.map((c: HaulierCandidate) => haulierDocument(c.doc, c.reasons)),
  suggested: m.suggested,
  notApproved: m.notApproved.map((d) => haulierDocument(d)),
  byHand: m.byHand.map((d) => haulierDocument(d)),
  fromBank: m.fromBank.map((d) => haulierDocument(d)),
  noted: m.noted.map((d) => haulierDocument(d)),
});

/** At most five numbers by name: "A, B and 3 more". */
const listed = (numbers: readonly string[]) => (numbers.length > 5 ? `${numbers.slice(0, 5).join(", ")} and ${numbers.length - 5} more` : numbers.join(", "));

const minDay = (days: (string | null)[]) => days.filter((d): d is string => !!d).sort()[0] ?? null;
const maxDay = (days: (string | null)[]) => days.filter((d): d is string => !!d).sort().at(-1) ?? null;

class BankStatementService {
  canAct = (actor: Pick<Actor, "role">) => canDecideQuoteInquiry(actor.role);

  private requireManager(actor: Actor) {
    if (!this.canAct(actor)) throw managersOnly();
  }

  /**
   * Reading a statement is for managers too (mock test council X6, K7): it shows every line of the company's account -
   * money out with its names, accounts and messages - not only the customers' payments. The same roles as the import
   * and the confirm (superadmin, admin, manager).
   */
  private requireReader(actor: Actor) {
    if (!this.canAct(actor)) throw readersOnly();
  }

  /** The invoices owed now, as Accounts Receivable shows them (the one place their figures are worked out). */
  private async openInvoices(actor: Actor): Promise<{ invoices: OpenInvoice[]; capped: boolean }> {
    const page = await receivableService.list(actor, "90d");
    return { invoices: page.rows.filter(isOwed).map(openInvoiceOf), capped: page.owedTruncated === true };
  }

  /**
   * What the money out among these entries is to Trucking's haulier invoices, by entry. An entry set aside is not
   * matched. `read` is false when Trucking does not answer: the statement still opens, and the screen says so.
   *
   * Two reads. Trucking hands what waits, what was paid lately and what the entries paid (from `handSince`, the by-hand
   * window). Then, for the entries `named` picks - those whose answer a second payment can change - the documents paid
   * from another bank entry that they name again, whenever paid (re-review of system-29): asked by their accounts and
   * symbols (namesIn), so the request grows with those entries, never with their texts.
   */
  private async haulierMatches(
    entries: BankStatementEntryRecord[],
    named: (m: HaulierMatch) => boolean,
  ): Promise<{ matches: Map<string, HaulierMatch>; read: boolean; capped: boolean }> {
    const out = entries.filter((e) => !e.credit && e.status === "not_incoming" && !e.reversal);
    const matches = new Map<string, HaulierMatch>();
    if (!out.length) return { matches, read: true, capped: false };
    const unread = (err: unknown) => {
      log.warn(err, "bank statement: the haulier invoices could not be read", { entries: out.length });
      return null;
    };
    const since = addDays(minDay(out.map(paidDayOf)) ?? businessDay(new Date()), -BY_HAND_DAYS);
    const answer = await trucking._internalHaulierBankDocuments({ entryIds: out.map((e) => e.id), handSince: since }).catch(unread);
    if (!answer) return { matches, read: false, capped: false };
    const matchAll = (documents: PayableDocument[]) => {
      const docs = prepareDocuments(documents);
      for (const e of out) matches.set(e.id, matchOutgoing({ ...e, amount: Number(e.amount), day: paidDayOf(e) }, docs));
    };
    matchAll(answer.documents);
    const ask = out.filter((e) => named(matches.get(e.id)!));
    if (!ask.length) return { matches, read: true, capped: answer.cut };
    const names = namesIn(ask);
    if (!names.symbols.length) return { matches, read: true, capped: answer.cut };
    const again = await trucking._internalHaulierBankNamed({ names }).catch(unread);
    // Not read: whether one of them pays a document a second time is not known - said as Trucking not read, never as no.
    if (!again) return { matches: new Map(), read: false, capped: false };
    const known = new Set(answer.documents.map((d) => d.id));
    const more = again.documents.filter((d) => !known.has(d.id));
    // A document paid long ago only adds a "paid twice?" to an entry; one already handed is kept as the first read had it.
    if (more.length) matchAll([...answer.documents, ...more]);
    return { matches, read: true, capped: answer.cut || again.cut };
  }

  /** The payments noted in Accounts Receivable around these incoming entries (one may be noted by hand already); none are read without an entry. */
  private async notedAround(companyId: string, incoming: readonly BankStatementEntryRecord[]): Promise<{ all: NotedPayment[]; byHand: PreparedPayments }> {
    const days = incoming.map(paidDayOf);
    const first = minDay(days);
    const last = maxDay(days);
    if (!first || !last) return { all: [], byHand: new Map() };
    const all = await repo.paymentsBetween(companyId, addDays(first, -NOTED_DAYS), addDays(last, NOTED_DAYS));
    return { all, byHand: prepareHandPayments(all) };
  }

  /**
   * Each payment that came back among these, with the payments it may be. The earlier returns of any statement are read
   * too: one take-back settles one return, and the earliest has it.
   */
  private async returnsOf(companyId: string, returns: readonly BankStatementEntryRecord[]): Promise<ReturnType<typeof returnedPaymentsOf>> {
    const days = returns.map(paidDayOf);
    const first = minDay(days);
    const last = maxDay(days);
    if (!first || !last) return returnedPaymentsOf(returns.map(returnedEntry), []);
    const from = addDays(first, -RETURN_DAYS);
    const [others, payments] = await Promise.all([repo.returnsBetween(companyId, from, last), repo.paymentsBetween(companyId, addDays(from, -RETURN_DAYS), last)]);
    const all = new Map([...others, ...returns].map((e) => [e.id, returnedEntry(e)]));
    return returnedPaymentsOf([...all.values()], payments);
  }

  // ── Reading a file ──

  /**
   * A manager reads a CAMT.053 file. Refused: the same file read before ("This statement was read on … by …"), a
   * file that is not a camt.053.001.02–08 statement or not well-formed, a file of several accounts. Only booked
   * entries are kept; money out is kept for the record only; an entry stored before from another file stays as it
   * is (decided or not). The file itself is not kept. An account that is not the company's own (Settings → Organization)
   * is asked about the first time: refused with `unknownAccount` until the manager says it is read all the same.
   */
  async importFile(actor: Actor, input: { fileName: string; contentBase64: string; otherAccount?: boolean }): Promise<BankStatementDetailResponse> {
    this.requireManager(actor);
    const fileName = String(input.fileName ?? "").trim();
    if (!fileName) throw APIError.invalidArgument("The file has no name");
    const base64 = String(input.contentBase64 ?? "")
      .replace(/^data:[^,]*;base64,/, "")
      .replace(/\s+/g, "");
    if (!base64) throw APIError.invalidArgument("The file is empty");
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw APIError.invalidArgument("The file did not arrive whole: send it again");
    if (base64.length > Math.ceil(MAX_BYTES / 3) * 4) throw APIError.invalidArgument("The file is larger than 10 MB");
    const bytes = Buffer.from(base64, "base64");
    if (!bytes.length) throw APIError.invalidArgument("The file is empty");
    const sha = createHash("sha256").update(bytes).digest("hex");
    await this.refuseReadBefore(actor.companyID, sha);

    let parsed;
    try {
      parsed = parseCamt053(bytes);
    } catch (err) {
      if (err instanceof Camt053Error) throw APIError.invalidArgument(err.message);
      throw err;
    }
    const accounts = [...new Set(parsed.statements.map((s) => s.iban))];
    if (accounts.length > 1) throw APIError.invalidArgument(`This file holds statements of ${accounts.length} accounts: read each account's file on its own`);
    // Pending and information-only entries are not money on the account yet; an entry given twice in the file is one.
    const entries: CamtEntry[] = bookedEntriesOnce(parsed);
    if (entries.length > MAX_ENTRIES) throw APIError.invalidArgument(`The file holds more than ${MAX_ENTRIES} entries: ask the bank for a shorter period`);

    if (!input.otherAccount) await this.refuseOtherAccount(actor.companyID, accounts[0] ?? "");

    const incoming = entries.some((e) => e.credit && !e.reversal);
    const invoices = prepareInvoices(incoming ? (await this.openInvoices(actor)).invoices : []);
    const by = await userEmailOf(actor.userID);
    const rows = await inTurns(entries, (e): Omit<NewBankStatementEntryRecord, "statementId"> => {
      const match = e.reversal ? { status: "not_incoming" as const, candidates: [] } : matchEntry({ ...e, day: paidDayOf(e) }, invoices);
      return {
        companyId: actor.companyID,
        entryKey: e.key,
        bookingDate: e.bookingDate,
        valueDate: e.valueDate,
        amount: e.amount.toFixed(2),
        currency: e.currency,
        credit: e.credit,
        reversal: e.reversal,
        variableSymbol: e.variableSymbol,
        constantSymbol: e.constantSymbol,
        specificSymbol: e.specificSymbol,
        endToEndId: e.endToEndId,
        counterpartyName: e.counterpartyName,
        counterpartyAccount: e.counterpartyAccount,
        message: e.message,
        status: match.status,
        candidates: match.candidates.map(storedCandidate),
      };
    });
    const currencies = [...new Set(parsed.statements.map((s) => s.currency).filter(Boolean))];
    const entryCurrencies = [...new Set(entries.map((e) => e.currency))];
    const bookings = entries.map((e) => e.bookingDate);
    const made = await repo.importStatement(
      {
        companyId: actor.companyID,
        fileName: fileName.slice(0, 300),
        fileSha256: sha,
        format: parsed.version,
        statementRef: parsed.statements
          .map((s) => s.id)
          .filter(Boolean)
          .join(", ")
          .slice(0, 500),
        accountIban: accounts[0] ?? "",
        currency: currencies.length === 1 ? currencies[0]! : entryCurrencies.length === 1 ? entryCurrencies[0]! : "",
        fromDate: minDay(parsed.statements.map((s) => s.fromDate)) ?? minDay(bookings),
        toDate: maxDay(parsed.statements.map((s) => s.toDate)) ?? maxDay(bookings),
        entries: entries.length,
        importedByUserId: actor.userID,
        importedBy: by,
      },
      rows,
    );
    if (!made) {
      // The same file was read by someone else a moment ago.
      await this.refuseReadBefore(actor.companyID, sha);
      throw APIError.alreadyExists("This statement was read a moment ago");
    }
    return this.detail(actor, made.statement.id);
  }

  private async refuseReadBefore(companyId: string, sha: string): Promise<void> {
    const earlier = await repo.bySha(companyId, sha);
    if (earlier) throw APIError.alreadyExists(`This statement was read on ${czDay(businessDay(earlier.createdAt))} by ${earlier.importedBy || "someone"}`);
  }

  /** An account the company does not list, on the first statement of it: the manager says it is read all the same. */
  private async refuseOtherAccount(companyId: string, account: string): Promise<void> {
    const profile = await invoiceProfileRepository.getByCompany(companyId);
    if (ownAccount(account, profile?.bankAccounts ?? []) !== false || (await repo.accountRead(companyId, account))) return;
    throw APIError.failedPrecondition(`This statement is of the account ${account}, which is not among your company's accounts in Settings → Organization`).withDetails({ unknownAccount: account });
  }

  // ── Reading ──

  /** The statements read (managers only: they hold every line of the account, money out too). */
  async list(actor: Actor): Promise<BankStatementListResponse> {
    this.requireReader(actor);
    const statements = await repo.list(actor.companyID);
    const ids = statements.map((s) => s.id);
    const [counts, unsettled] = await Promise.all([repo.statusCounts(actor.companyID, ids), repo.confirmedWithRest(actor.companyID, ids)]);
    const now = await repo.takenBackKinds(
      actor.companyID,
      unsettled.flatMap((e) => e.allocations.map((a) => a.paymentId)),
    );
    // Only the money out of the last HAULIER_LIST_DAYS (by the day the statement matches it on, as its page does), at most
    // HAULIER_LIST_ENTRIES of it: an older statement counts 0 here, its page what waits. Cut short, the list says so.
    const read = await repo.outgoingSince(actor.companyID, addDays(businessDay(new Date()), -HAULIER_LIST_DAYS), HAULIER_LIST_ENTRIES + 1);
    const recentOut = read.slice(0, HAULIER_LIST_ENTRIES);
    const hauliers = await this.haulierMatches(recentOut, (m) => m.state !== "noted");
    const returns = recentOut.filter((e) => e.reversal);
    const cameBack = await this.returnsOf(actor.companyID, returns);
    const waiting = new Map<string, Waiting>();
    const add = (statementId: string, what: keyof Waiting) => {
      const w = waiting.get(statementId) ?? { ...NOTHING_WAITS };
      w[what] += 1;
      waiting.set(statementId, w);
    };
    for (const e of recentOut) {
      const state = hauliers.matches.get(e.id)?.state;
      if (state === "waiting") add(e.statementId, "hauliersToDecide");
      else if (state === "from_bank") add(e.statementId, "hauliersTwice");
    }
    for (const e of returns) if (!cameBack.get(e.id)?.done) add(e.statementId, "returned");
    const byStatement = new Map<string, StatusCount[]>();
    for (const c of counts) byStatement.set(c.statementId, [...(byStatement.get(c.statementId) ?? []), c]);
    for (const e of unsettled) {
      const state = storedEntryState(e, now);
      if (state.overpaid) add(e.statementId, "overpaid");
      // A payment of it was taken back: it waits again, as its page says (stored as confirmed or set aside still).
      if (state.reopened) {
        byStatement.set(e.statementId, [...(byStatement.get(e.statementId) ?? []), { statementId: e.statementId, status: "proposed", n: 1 }, { statementId: e.statementId, status: e.status, n: -1 }]);
      }
    }
    return {
      statements: statements.map((s) => summaryOf(s, countsOf(byStatement.get(s.id) ?? [], s.entries, waiting.get(s.id)))),
      hauliersRead: hauliers.read,
      hauliersCapped: read.length > HAULIER_LIST_ENTRIES || hauliers.capped,
      canAct: this.canAct(actor),
    };
  }

  /**
   * The statement with its entries: its own and those of its account and days another file stored first. An entry
   * still to decide gets its candidates worked out again from the invoices owed now (one paid meanwhile drops out).
   */
  async detail(actor: Actor, statementId: string): Promise<BankStatementDetailResponse> {
    this.requireReader(actor);
    if (!isUuid(statementId)) throw notThere();
    const statement = await repo.byId(actor.companyID, statementId);
    if (!statement) throw notThere();
    const entries = await repo.entriesOf(statement);
    const now = await repo.takenBackKinds(
      actor.companyID,
      entries.flatMap((e) => e.allocations.map((a) => a.paymentId)),
    );
    const states = new Map(entries.map((e) => [e.id, storedEntryState(e, now)]));
    const open = entries.filter((e) => (DECIDABLE.includes(e.status) || states.get(e.id)!.reopened) && e.credit);
    const returns = entries.filter((e) => e.reversal && !e.credit && e.status === "not_incoming");
    const [{ invoices, capped }, files, hauliers, payments, cameBack] = await Promise.all([
      open.length ? this.openInvoices(actor) : Promise.resolve({ invoices: [] as OpenInvoice[], capped: false }),
      repo.fileNames(actor.companyID, entries.filter((e) => e.statementId !== statement.id).map((e) => e.statementId)),
      this.haulierMatches(entries, (m) => m.state !== "noted"),
      this.notedAround(actor.companyID, open),
      this.returnsOf(actor.companyID, returns),
    ]);
    const prepared = prepareInvoices(invoices);
    const byKey = new Map<string, BankStatementEntryRecord[]>();
    for (const e of entries) byKey.set(keyOnce(e.entryKey), [...(byKey.get(keyOnce(e.entryKey)) ?? []), e]);
    const items = await inTurns(entries, (e) =>
      this.entryItem(e, {
        statement,
        invoices: prepared,
        files,
        now,
        state: states.get(e.id)!,
        haulier: hauliers.matches.get(e.id) ?? null,
        payments,
        back: cameBack.get(e.id) ?? null,
        repeats: byKey.get(keyOnce(e.entryKey)) ?? [],
      }),
    );
    const own = items.filter((i) => !i.firstReadIn);
    const ownCounts = countsOf(
      own.map((i) => ({ status: i.status, n: 1 })),
      statement.entries,
      {
        hauliersToDecide: own.filter((i) => i.haulier?.state === "waiting").length,
        hauliersTwice: own.filter((i) => i.haulier?.state === "from_bank").length,
        returned: own.filter((i) => i.returned && !i.returned.done).length,
        overpaid: own.filter((i) => i.status === "confirmed" && i.unallocated > 0).length,
      },
    );
    return {
      statement: summaryOf(statement, ownCounts),
      entries: items,
      canAct: this.canAct(actor),
      fileKept: false,
      candidatesCapped: capped,
      hauliersRead: hauliers.read,
      hauliersCapped: hauliers.capped,
      today: businessDay(new Date()),
    };
  }

  private entryItem(
    e: BankStatementEntryRecord,
    around: {
      statement: BankStatementRecord;
      invoices: PreparedInvoices;
      files: Map<string, string>;
      now: PaymentsNow;
      state: EntryAllocationState;
      haulier: HaulierMatch | null;
      payments: { byHand: PreparedPayments };
      /** A payment that came back: the payments it may be */
      back: { payments: NotedPayment[]; done: boolean } | null;
      /** The statement's entries under this one's reference, itself too */
      repeats: readonly BankStatementEntryRecord[];
    },
  ): BankStatementEntryItem {
    const { statement, invoices, files, now, state, haulier, payments, back, repeats } = around;
    const amount = Number(e.amount);
    const open = DECIDABLE.includes(e.status) || state.reopened;
    // A reopened entry is matched for what is free on it, not its whole amount.
    const toDecide = { ...e, amount: state.reopened ? state.free : amount, day: paidDayOf(e) };
    const fresh = open ? matchEntry(toDecide, invoices) : null;
    return {
      id: e.id,
      entryKey: e.entryKey,
      bankReference: bankReferenceOf(e.entryKey),
      repeated: repeats.length > 1,
      bookingDate: e.bookingDate,
      valueDate: e.valueDate,
      amount,
      currency: e.currency,
      credit: e.credit,
      variableSymbol: e.variableSymbol,
      constantSymbol: e.constantSymbol,
      specificSymbol: e.specificSymbol,
      endToEndId: e.endToEndId,
      counterpartyName: e.counterpartyName,
      counterpartyAccount: e.counterpartyAccount,
      message: e.message,
      // An open entry's status follows its candidates now (a credit with none is no_match, one with some proposed).
      status: fresh && fresh.status !== "not_incoming" ? fresh.status : e.status,
      candidates: fresh
        ? fresh.candidates.map(candidateItem)
        : e.candidates.map((c) => candidateItem({ ...c, dueDate: "", version: 0 })),
      allocations: e.allocations.map((a) => ({ invoiceId: a.invoiceId, number: a.number, amount: Number(a.amount), paymentId: a.paymentId, takenBack: now.takenBack.has(a.paymentId), refunded: refundedOf(a, now.amounts) })),
      notedAlready: fresh && e.credit ? [...notedByHand(toDecide, toDecide.amount, payments.byHand).map(notedItem), ...notedFromRepeats(e, repeats, now.takenBack)] : [],
      bookedTooEarly: fresh && !fresh.candidates.length ? bookedTooEarlyFor(toDecide, invoices) : [],
      returned: back
        ? { done: back.done, payments: back.payments.map((p) => ({ invoiceId: p.invoiceId, number: p.number, amount: p.amount, paidOn: p.paidOn, takenBack: p.takenBack === "reversed" })) }
        : null,
      haulier: haulier ? haulierItem(haulier) : null,
      unallocated: e.status === "confirmed" || state.reopened ? round2(state.free) : 0,
      reopened: state.reopened,
      decidedAt: e.decidedAt ? e.decidedAt.toISOString() : null,
      decidedBy: e.decidedBy,
      decisionReason: e.decisionReason,
      version: e.version,
      firstReadIn: e.statementId !== statement.id ? { statementId: e.statementId, fileName: files.get(e.statementId) ?? "" } : null,
    };
  }

  private async entry(actor: Actor, statementId: string, entryId: string): Promise<{ statement: BankStatementRecord; entry: BankStatementEntryRecord }> {
    if (!isUuid(statementId)) throw notThere();
    if (!isUuid(entryId)) throw entryNotThere();
    const statement = await repo.byId(actor.companyID, statementId);
    if (!statement) throw notThere();
    const entry = await repo.entryOf(statement, entryId);
    if (!entry) throw entryNotThere();
    return { statement, entry };
  }

  /** The entry's allocations as they stand now (its payments taken back since, if any; a reversed one frees nothing). */
  private async stateOf(actor: Actor, entry: BankStatementEntryRecord): Promise<EntryAllocationState> {
    return storedEntryState(entry, await repo.takenBackKinds(actor.companyID, entry.allocations.map((a) => a.paymentId)));
  }

  private refuseDecided(entry: BankStatementEntryRecord, state?: EntryAllocationState) {
    if (state?.reopened || state?.overpaid) return;
    const problem = decidableProblem({ status: entry.status, decidedBy: entry.decidedBy, decidedOn: entry.decidedAt ? czDay(businessDay(entry.decidedAt)) : null });
    if (problem) throw APIError.failedPrecondition(problem);
  }

  // ── Deciding ──

  /**
   * The payments noted already that this entry seems to be, for what is put on the invoices now: by hand on the same
   * days, or from the same entry listed twice (Finance mock test 226, 313, 212).
   */
  private async notedAlready(actor: Actor, entry: BankStatementEntryRecord, amount: number, items: readonly { invoiceId: string; amount: number }[]): Promise<BankEntryNotedItem[]> {
    const day = paidDayOf(entry);
    if (!day) return [];
    const once = keyOnce(entry.entryKey);
    const [{ all, byHand }, repeats] = await Promise.all([
      this.notedAround(actor.companyID, [entry]),
      repo.byKeys(actor.companyID, [once, ...Array.from({ length: REPEATS - 1 }, (_, i) => `${once}#${i + 2}`)]),
    ]);
    const { takenBack } = await repo.takenBackKinds(
      actor.companyID,
      repeats.filter((x) => x.id !== entry.id).flatMap((x) => x.allocations.map((a) => a.paymentId)),
    );
    const hand = new Map([...notedByHand({ ...entry, amount, day }, amount, byHand), ...notedOnInvoices({ currency: entry.currency, day }, items, all)].map((p) => [p.id, p]));
    return [...[...hand.values()].map(notedItem), ...notedFromRepeats(entry, repeats, takenBack)];
  }

  /**
   * A manager confirms an incoming entry as payments of one or several invoices (amounts in the entry's currency,
   * each at most what is left to pay on its invoice, together at most the entry). The payments are noted by
   * receivableService.noteAllocations (all or nothing, each invoice's version checked, the booking day as the day paid,
   * the bank's own reference of the entry) in the same transaction as the entry's change, from the entry's version:
   * a double click or a second manager never notes it twice. A payment noted already that this one seems to be refuses it
   * (`notedAlready`) until the manager says it is another payment. A confirmed entry with a part on no invoice (an
   * overpayment) may be confirmed again for that part.
   */
  async confirm(
    actor: Actor,
    statementId: string,
    entryId: string,
    input: { version: number; items: { invoiceId: string; receivableVersion: number; amount: number }[]; anotherPayment?: boolean },
  ): Promise<BankStatementDetailResponse> {
    this.requireManager(actor);
    const items = (input.items ?? []).map((i) => ({ invoiceId: String(i.invoiceId ?? "").trim(), receivableVersion: Number(i.receivableVersion), amount: Number(i.amount) }));
    if (items.some((i) => !isUuid(i.invoiceId))) throw APIError.invalidArgument("An invoice chosen is not there");
    if (items.some((i) => !Number.isInteger(i.receivableVersion))) throw APIError.invalidArgument("Open the statement again: an invoice's version is missing");
    const { statement, entry } = await this.entry(actor, statementId, entryId);
    // A payment it noted taken back since: the entry may be confirmed again for what is free on it, as a confirmation
    // of its own (its own idempotency keys), the earlier allocations kept and shown as taken back.
    const state = await this.stateOf(actor, entry);
    // An overpaid entry seen as it is now is decided further; from the version before, it is the first confirm sent again.
    const further = state.reopened || (state.overpaid && entry.version === input.version);
    if (entry.status === "confirmed" && !further && sameAllocations(state.lastRound, items)) return this.detail(actor, statementId);
    this.refuseDecided(entry, state);
    if (!entry.credit) throw APIError.failedPrecondition("This entry is money out of the account: it is not a customer's payment");
    if (entry.version !== input.version) throw changedMeanwhile();
    const paidOn = entry.bookingDate ?? entry.valueDate;
    if (!paidOn) throw APIError.failedPrecondition("This entry has no booking day: note its payment on the invoice by hand");

    // The invoices as they are now (the owed ones on the page; one chosen beyond it read on its own).
    const { invoices } = await this.openInvoices(actor);
    const known = new Map(invoices.map((i) => [i.invoiceId, { number: i.number, leftToPay: i.leftToPay, currency: i.currency, owed: true, payableFrom: i.payableFrom }]));
    for (const id of new Set(items.map((i) => i.invoiceId))) {
      if (known.has(id)) continue;
      // Only an invoice that isn't there reads as not owed; any other failure says so, never "not owed any more".
      const row = await receivableService
        .detail(actor, id)
        .then((d) => d.row)
        .catch((err: unknown) => {
          if (err instanceof APIError && err.code === ErrCode.NotFound) return null;
          throw err;
        });
      if (row) known.set(id, { number: row.number, leftToPay: row.leftToPay, currency: row.currency, owed: isOwed(row), payableFrom: openInvoiceOf(row).payableFrom });
    }
    const amount = further ? state.free : Number(entry.amount);
    const problem = allocationProblem({ amount, currency: entry.currency, day: paidOn, today: businessDay(new Date()) }, items, known);
    if (problem) throw APIError.failedPrecondition(problem);
    if (!input.anotherPayment) {
      const noted = await this.notedAlready(actor, entry, amount, items);
      if (noted.length) throw APIError.failedPrecondition(notedProblem(noted)).withDetails({ notedAlready: noted });
    }

    const by = await userEmailOf(actor.userID);
    const note = `Bank statement ${statement.fileName}${entry.counterpartyName ? `, ${entry.counterpartyName}` : ""}`;
    // noteAllocations inside a caller's transaction needs the receivables made and their old Paid carried over first.
    await receivableService.prepareInvoices(
      actor,
      items.map((i) => i.invoiceId),
    );
    const row = await repo.confirm(actor.companyID, entry.id, input.version, { userId: actor.userID, by }, async (tx): Promise<BankEntryAllocation[]> => {
      const noted = await receivableService.noteAllocations(
        actor,
        {
          paidOn,
          bankRef: bankReferenceOf(entry.entryKey),
          note,
          idempotencyKeyPrefix: bankKeyPrefix(entry.id, further ? state.nextRound : 1),
          currency: entry.currency,
          items: items.map((i) => ({ invoiceId: i.invoiceId, version: i.receivableVersion, amount: round2(i.amount) })),
        },
        tx,
      );
      const ids = new Map(noted.map((n) => [n.invoiceId, n.paymentId]));
      const made = items.map((i): BankEntryAllocation => {
        const paymentId = ids.get(i.invoiceId);
        // Never store a confirm whose payments can't be named: everything is rolled back.
        if (!paymentId) throw new Error(`noteAllocations named no payment for invoice ${i.invoiceId}`);
        const line: BankEntryAllocation = { invoiceId: i.invoiceId, number: known.get(i.invoiceId)?.number ?? "", amount: round2(i.amount), paymentId };
        return further ? { ...line, round: state.nextRound } : line;
      });
      // The earlier confirmations' allocations stay on the entry (shown as taken back where they were).
      return further ? [...entry.allocations, ...made] : made;
    }, further);
    if (!row) {
      const { entry: now } = await this.entry(actor, statementId, entryId);
      const nowState = await this.stateOf(actor, now);
      if (now.status === "confirmed" && !nowState.reopened && sameAllocations(nowState.lastRound, items)) return this.detail(actor, statementId);
      this.refuseDecided(now, nowState);
      throw changedMeanwhile();
    }
    for (const id of new Set(items.map((i) => i.invoiceId))) {
      await deliverInvoiceFollowups(id).catch((err: unknown) => log.warn(err, "bank statement: follow-ups not delivered now (the outbox retries)", { invoiceId: id }));
    }
    return this.detail(actor, statementId);
  }

  /**
   * A manager confirms money out as the payment of these haulier documents (credit notes are what was taken off it).
   * Trucking notes it on its invoices, all or nothing, with the entry's id and the day the bank booked it; the entry
   * itself is not changed here. Where Trucking asks for a reason first (another amount, another account, a VAT or
   * claim check that fails) nothing is noted and the refusal carries the reasons (payReasons). Again: no harm done.
   */
  async payHauliers(actor: Actor, statementId: string, entryId: string, input: { items: { id: string; version: number }[]; reason?: string }): Promise<BankStatementDetailResponse> {
    assertMaxChars(input.reason, 500, "The reason");
    this.requireManager(actor);
    const items = (input.items ?? []).map((i) => ({ id: String(i.id ?? "").trim(), version: Number(i.version) }));
    if (!items.length) throw APIError.invalidArgument("Choose at least one haulier invoice this payment pays");
    if (items.some((i) => !isUuid(i.id) || !Number.isInteger(i.version))) throw APIError.invalidArgument("Open the statement again: an invoice chosen is not there");
    const { statement, entry } = await this.entry(actor, statementId, entryId);
    // Under the entry's lock, so its statement is not removed while Trucking notes the payment from it.
    const answer = await repo.holding(actor.companyID, entry.id, async (now) => {
      if (now.credit) throw APIError.failedPrecondition("This entry is money in: it paid no haulier");
      if (now.status !== "not_incoming") this.refuseDecided(now);
      const day = paidDayOf(now);
      if (!day) throw APIError.failedPrecondition("This entry has no booking day: note its payment on the haulier invoice by hand");
      return trucking._internalHaulierPaidFromBank({
        entry: { id: now.id, amount: Number(now.amount), currency: now.currency, day, account: now.counterpartyAccount, text: `Bank statement ${statement.fileName}` },
        items,
        reason: String(input.reason ?? "").trim() || undefined,
      });
    });
    if (!answer) throw APIError.notFound("The statement of this entry was removed meanwhile: nothing was noted");
    const { noted, reasons } = answer.done;
    if (!noted) throw APIError.failedPrecondition(`Before noting the payment: ${reasons.join("; ")}. The money went already: note it with the reason`).withDetails({ payReasons: reasons });
    // Set aside by somebody else at the same moment: Trucking has it as a payment now, so it is not set aside.
    await repo.unignoreOutgoing(actor.companyID, entry.id);
    return this.detail(actor, statementId);
  }

  /**
   * A manager sets an open entry aside with a reason (not a customer's payment, noted otherwise, …); also money out
   * that only looks like a haulier's payment, which then no longer waits.
   */
  async ignore(actor: Actor, statementId: string, entryId: string, input: { version: number; reason: string; free?: number }): Promise<BankStatementDetailResponse> {
    assertMaxChars(input.reason, 1000, "The reason");
    this.requireManager(actor);
    const reason = String(input.reason ?? "").trim();
    const bad = ignoreProblem(reason);
    if (bad) throw APIError.invalidArgument(bad);
    const { entry } = await this.entry(actor, statementId, entryId);
    const state = await this.stateOf(actor, entry);
    const out = !entry.credit && entry.status === "not_incoming";
    if (!out) this.refuseDecided(entry, state);
    if (entry.version !== input.version) throw changedMeanwhile();
    // A payment of it was taken back since the manager looked: more would be set aside than he saw.
    if (!out && input.free !== undefined && round2(input.free) !== (state.reopened || state.overpaid ? state.free : Number(entry.amount))) throw changedMeanwhile();
    if (out) await this.refuseNotedOnHauliers(entry);
    const by = await userEmailOf(actor.userID);
    const decision = { userId: actor.userID, by, reason: reason.slice(0, 1000) };
    const row = out ? await repo.ignoreOutgoing(actor.companyID, entry.id, input.version, decision) : await repo.ignore(actor.companyID, entry.id, input.version, decision, state.reopened || state.overpaid);
    if (!row) {
      const { entry: now } = await this.entry(actor, statementId, entryId);
      this.refuseDecided(now, await this.stateOf(actor, now));
      throw changedMeanwhile();
    }
    // Noted on a haulier invoice at the same moment: the payment stands, so the entry is not set aside after all.
    if (out) {
      await this.refuseNotedOnHauliers(row).catch(async (err: unknown) => {
        await repo.unignoreOutgoing(actor.companyID, row.id);
        throw err;
      });
    }
    return this.detail(actor, statementId);
  }

  /** An entry set aside by mistake waits again: money out as it was, money in to be decided, or confirmed as far as payments of it stand. */
  async reopen(actor: Actor, statementId: string, entryId: string, input: { version: number }): Promise<BankStatementDetailResponse> {
    this.requireManager(actor);
    const { entry } = await this.entry(actor, statementId, entryId);
    if (entry.status !== "ignored") throw APIError.failedPrecondition("This entry is not set aside: open the statement again to see how it is now");
    if (entry.version !== input.version) throw changedMeanwhile();
    const status = !entry.credit ? "not_incoming" : entry.allocations.length ? "confirmed" : entry.candidates.length ? "proposed" : "no_match";
    if (!(await repo.reopen(actor.companyID, entry.id, input.version, status))) throw changedMeanwhile();
    return this.detail(actor, statementId);
  }

  /**
   * A statement read by mistake (another account, a test file) is taken off with its entries, and its file may be read
   * again. Refused while a payment noted from one of its entries stands - on a customer's invoice or on a haulier's in
   * Trucking - and while a later statement shows entries this one read first.
   */
  async remove(actor: Actor, statementId: string): Promise<BankStatementRemoveResponse> {
    this.requireManager(actor);
    if (!isUuid(statementId)) throw notThere();
    const statement = await repo.byId(actor.companyID, statementId);
    if (!statement) throw notThere();
    const later = await repo.leaningOn(statement);
    if (later) throw APIError.failedPrecondition(`${later.fileName} shows entries that were read from this file first: remove ${later.fileName} before this one`);
    const by = await userEmailOf(actor.userID);
    const removed = await repo.remove(actor.companyID, statement.id, { userId: actor.userID, by }, async (entries) => {
      const allocations = entries.flatMap((e) => e.allocations);
      const { takenBack } = await repo.takenBackKinds(actor.companyID, allocations.map((a) => a.paymentId));
      const standing = [...new Set(allocations.filter((a) => !takenBack.has(a.paymentId)).map((a) => a.number))];
      if (standing.length) throw APIError.failedPrecondition(`Payments noted from this statement stand on ${listed(standing)}: take them back on the invoices first`);
      const { matches, read } = await this.haulierMatches(entries, () => false);
      if (!read) throw APIError.unavailable("Trucking could not be read just now, so whether this statement paid a haulier is not known: try again in a moment");
      const paid = [...new Set([...matches.values()].flatMap((m) => m.noted.map((d) => d.invoiceNumber)))];
      if (paid.length) throw APIError.failedPrecondition(`Payments noted from this statement stand on the haulier invoices ${listed(paid)}: take them back in Trucking first`);
    });
    if (!removed) throw notThere();
    return { fileName: removed.fileName };
  }

  /**
   * Money out that Trucking has as the payment of haulier invoices is not set aside (review of step 8): the invoices
   * would stay paid from an entry that says it paid nothing, and a payment taken back could not make it wait again.
   * Trucking not answering refuses too - what the entry paid is not known then.
   */
  private async refuseNotedOnHauliers(entry: BankStatementEntryRecord): Promise<void> {
    const { matches, read } = await this.haulierMatches([{ ...entry, status: "not_incoming" }], () => false);
    if (!read) throw APIError.unavailable("Trucking could not be read just now, so whether this entry paid a haulier is not known: try again in a moment");
    const noted = matches.get(entry.id)?.noted ?? [];
    if (noted.length) throw APIError.failedPrecondition(`This payment is noted on ${noted.map((d) => d.invoiceNumber).join(", ")} in Trucking: take the payment back on the invoice first`);
  }
}

export const bankStatementService = new BankStatementService();
