import { randomUUID } from "node:crypto";
import { NOT_REACHED, refreshHaulierVat } from "./vatRegister.service";
import { cleanDifference, DIFFERENCE_ACTION_LABEL, linesAbove, type DifferenceInput } from "../lib/differenceDecision";
import { rechargeCosts, type CostsPayload } from "../lib/truckingLinks";
import { chargedPrice, invoiceableCancelled } from "../lib/tripCharges";
import log from "encore.dev/log";
import { APIError, ErrCode } from "encore.dev/api";
import { customers, shipments } from "~encore/clients";
import { inTx, type Tx } from "../db/db";
import { haulierInvoiceRepository, type LineValues, type StoredInvoice } from "../repositories/haulierInvoice.repository";
import { haulierRepository } from "../repositories/haulier.repository";
import { tripRepository } from "../repositories/trip.repository";
import { legRepository } from "../repositories/leg.repository";
import { consignmentRepository } from "../repositories/consignment.repository";
import { exceptionRepository } from "../repositories/exception.repository";
import { truckingDocumentRepository } from "../repositories/truckingDocument.repository";
import { truckingOutboxRepository, type TruckingOutboxInput } from "../repositories/truckingOutbox.repository";
import { appendEvent, lastInvoicePaidEvent } from "../repositories/event.repository";
import { truckingDocumentBucket } from "../storage/documentBucket";
import type { TruckingHaulierInvoiceRecord, TruckingHaulierInvoiceLineRecord } from "../schemas/haulierInvoice.schema";
import type { ClaimTargetKind } from "../schemas/avizace.schema";
import type { TruckingEventKind } from "../schemas/truckingEvent.schema";
import type { FileDownload, HaulierProfile, PriceSnapshot } from "../interfaces/interfaces";
import type {
  BankDocumentNames,
  BankPayableDocument,
  BankPaymentEntry,
  HaulierCreditNoteInput,
  HaulierInvoice,
  HaulierInvoiceCandidate,
  HaulierInvoiceCounts,
  HaulierInvoiceFact,
  HaulierInvoiceInput,
  HaulierInvoiceLineInput,
  HaulierInvoicePermissions,
  HaulierInvoiceStatus,
  HaulierInvoiceTargetKind,
  HaulierInvoiceView,
  HaulierInvoiceViewCounts,
  UnpaidHaulierInvoice,
} from "../interfaces/haulierInvoice.interfaces";
import type { Actor } from "../../../lib/rbac";
import { isUuid } from "../../../lib/uuid";
import { businessDay, daysOverdue, isRealYmd } from "../../../lib/businessDate";
import { isUniqueViolation } from "../../../lib/db/errors";
import { servedFileType } from "../../../lib/fileType";
import {
  autoApprovalHolds,
  priceRaisedRefusal,
  bankAccountCheck,
  bankAccountReason,
  bankSumReason,
  claimGivenUpHolds,
  claimGivenUpRefusal,
  claimedBackOnLine,
  claimHolds,
  claimPayReasons,
  CONVERTED_TOLERANCE_CENTS,
  czechVatPayer,
  identityHolds,
  POD_CHANGED,
  isPodHold,
  samePodHolds,
  withPodHoldsNow,
  podPayReasons,
  stricterIdentity,
  matchLineOf,
  creditLine,
  creditOwed,
  creditedLabel,
  type LineClaimState,
  cleanInvoiceInput,
  cleanReason,
  currentStatus,
  claimsDecidedSince,
  FIGURES_CHANGED,
  figuresChanged,
  FOUR_EYES,
  invoiceBlockReasons,
  matchInvoice,
  OPEN_STATUSES,
  approvalPapersRefusal,
  dueDateNote,
  paymentReasons,
  vatCheckRefusal,
  ourDueDate,
  paperHolds,
  paperPayReasons,
  sameAsSaved,
  AMOUNTS_CORRECTED,
  amountsChanged,
  podHolds,
  vatRegimeHolds,
  type CleanInvoice,
  type HaulierVatParty,
  type PodProof,
  type VatIdentity,
} from "../lib/haulierInvoiceRules";
import { realCosts, type RealTarget, type TargetJob } from "../lib/haulierInvoiceReal";
import { eurRate } from "./rate.service";
import { partnerLegRef } from "../lib/truckingLinks";
import { haulierClaims, type TargetClaims } from "../lib/haulierClaims";
import type { CreditNoteRef, TargetCredits } from "../repositories/haulierInvoice.repository";
import { isInternalDepartment } from "../lib/internalRules";
import { checkUpload, type CheckedFile } from "../lib/truckingFiles";
import { answerOf } from "../lib/managersApprovals";
import { isManager, requireManager } from "../lib/roles";
import { userName } from "../lib/users";
import { screeningsOf } from "./screeningRead";
import { screeningStop, type ScreeningRead } from "../lib/haulierScreening";
import { SETTLED_DAYS } from "../lib/managersLimits";
import { toProfile } from "./haulier.service";
import { deliverDue } from "./truckingOutbox.service";

// Haulier invoices (Phase 6 B): entered against the haulier's done trips and partner deliveries,
// matched EXACTLY against what we expect to pay (the target's cost less claims) - an exact match
// is approved automatically, any difference waits for a manager's approval or rejection with a
// reason. Payment is never approved while the haulier fails the VAT bank-account check (ručení
// za DPH): BLOCKED, for everyone. On approval the real cost reaches the jobs: Road Department
// jobs' Trucking buying rows get it (outbox "real_costs"), internal jobs keep it in Trucking's
// ledger (the line's allocations).

export const INVOICE_CONFLICT = "The invoice was changed by someone else. Reload and try again.";
export const POHODA_MARK_CONFLICT = "The document was changed or went to Pohoda in an export meanwhile. Reload it and look again.";
const EDITABLE = OPEN_STATUSES;
const APPROVABLE: HaulierInvoiceStatus[] = ["NEEDS_APPROVAL", "BLOCKED"];
const APPROVE_WHAT = "approve a haulier invoice";
/** requireManager's refusal of approve() (lib/roles), said beside the document too. */
const APPROVE_MANAGERS_ONLY = `Only a manager can ${APPROVE_WHAT}`;
const AUTO_APPROVER = "Exact match (automatic)";
const row0Currency = (c: string): "CZK" | "EUR" => (c === "EUR" ? "EUR" : "CZK");
const owedTo = (actor: Actor, job: { consignmentId: string; shipmentId: string }, kind: "costs", payload: CostsPayload): TruckingOutboxInput => ({
  consignmentId: job.consignmentId,
  shipmentId: job.shipmentId,
  kind,
  payload,
  actingUserId: actor.userID,
  actingRole: actor.role,
});

const FRAUD_HOLDS = "The haulier is blocked for fraud: its payments are held until another manager than the one who blocked it lifts the block";
const AUTO_REASON = "Every line and the net total match the expected cost exactly";

const bad = (message: string) => APIError.invalidArgument(message);

/** A line's target as resolved against the trips and legs. */
interface ResolvedLine {
  input: HaulierInvoiceLineInput;
  ref: string;
  cost: number;
  claimed: number;
  expected: number;
  currency: "CZK" | "EUR";
  /** The cost matched against (buy total), to see it did not change before the save */
  buyTotal: number;
  /** The price as matched - its currency and lines (a cancellation charge, a return's charge, the extras) - read again under the haulier's lock */
  priced: string;
  /** A manager changed the price after the order went out (owner decision 7) */
  repriced: boolean;
  /** Who raised it then: none of them approves the invoice (Owl Council 4, K20) */
  raisedBy: string[];
  /** What the line's payment waits for (Owl Council 3, D12): a trip's kind, a partner delivery's consignment */
  proof: { tripKind: string } | { consignmentId: string };
  /** A claim open in the job's claims file (Owl Council 3, D15), in the price's currency: the payment waits */
  openClaims: number;
  /** What the claims file no longer claims of a claim a manager decided (Test Council S7-02), in the price's currency: a manager approves the payment */
  claimsGivenUp: number;
  /** Who gave those claims up there: none of them approves the payment */
  claimsGivenUpBy: string[];
  /** A CZK line against an EUR price (Owl Council 3, F7): what is expected in EUR and the ČNB rate it is turned into CZK at */
  price: { currency: "EUR"; expected: number; rate: number } | null;
}

/** The ČNB rate a CZK invoice turns its EUR prices into CZK at: of its DUZP, else of its issue day. */
const rateDayOf = (r: { duzp: string | null; issueDate: string }) => r.duzp ?? r.issueDate;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A credit note's line as checked against its invoice's line for the same trip or delivery. */
interface ResolvedCredit {
  input: HaulierInvoiceLineInput;
  /** The invoice's line it gives back on */
  line: TruckingHaulierInvoiceLineRecord;
  ref: string;
  /** What is expected back: the credit owed for claims accepted since the invoice was approved */
  expected: number;
  /** What the invoice's other approved credit notes give back on it (the real cost is planned on this) */
  approvedOther: number;
}

/** "Credit note" or "Haulier invoice", for the history. */
const docWord = (r: Pick<TruckingHaulierInvoiceRecord, "kind">) => (r.kind === "CREDIT_NOTE" ? "Credit note" : "Haulier invoice");

/** A haulier with a VAT id is a VAT payer; one whose VAT details could not be read is taken as one (its DUZP is asked). */
const vatPayer = (party: HaulierVatParty | null): boolean => (party ? !!party.dic.trim() : true);

/** The VAT id and country an invoice was saved with; null when not known (one saved before migration 0019). */
const identityOf = (r: { haulierVatId?: string | null; haulierCountry?: string | null }): VatIdentity | null =>
  r.haulierVatId || r.haulierCountry ? { dic: r.haulierVatId ?? "", country: r.haulierCountry ?? "" } : null;

/** The VAT id and country a manager approved the haulier with (Test Council S7-03); null when none is kept (approved before they were). */
const approvedIdentity = (profile: HaulierProfile | null): VatIdentity | null => profile?.vetted?.vatIdentity ?? null;

/**
 * The haulier's VAT id and country as the rules read them (Test Council S7-03): the Customer Database's of today, or
 * - when those would switch the VAT register's rules off - the ones a manager approved the haulier with.
 */
const ruledParty = (read: HaulierVatParty | null, profile: HaulierProfile | null): HaulierVatParty | null => stricterIdentity(read, approvedIdentity(profile));

/** The VAT id and country to keep on the invoice from the Customer Database's answer ("" when it gave none). */
const identityValues = (party: HaulierVatParty | null) => ({ haulierVatId: party?.dic.trim() ?? "", haulierCountry: party?.country.trim().toUpperCase() ?? "" });

/** The invoice's gross total in CZK: an EUR one at the ČNB rate of its DUZP (or issue day); null when the rate could not be read. */
async function grossCzk(clean: CleanInvoice): Promise<number | null> {
  if (clean.currency === "CZK") return clean.totalGross;
  const rate = await eurRate(clean.duzp ?? clean.issueDate).catch(() => null);
  return rate ? round2(clean.totalGross * rate.rate) : null;
}

/**
 * The invoice's due dates as saved (Owl Council 3, D12): ours - the day we received it plus the
 * haulier's agreed payment days - and the one printed on it. Without known payment days ours is the
 * printed one.
 */
const dueDates = (clean: CleanInvoice, profile: HaulierProfile | null) => ({
  dueDate: ourDueDate(clean.receivedOn, profile?.paymentDays) ?? clean.dueDate,
  statedDueDate: clean.dueDate,
  receivedOn: clean.receivedOn,
});

const INVOICE_VIEWS: HaulierInvoiceView[] = ["toPay", "overdue", "notInPohoda", "creditOwed"];
const INVOICE_STATUSES: HaulierInvoiceStatus[] = ["DRAFT", "MATCHED", "NEEDS_APPROVAL", "APPROVED", "BLOCKED", "REJECTED"];

/** At most this many invoices are read for the managers' Money tab, what is not settled first. */
const MAX_MONEY = 3000;

/** At most this many of a haulier's unpaid invoices are handed to What we owe at once. */
const MAX_UNPAID = 10_000;

/** At most this many documents not paid (and as many noted by hand) are matched to a bank statement. */
const MAX_BANK_DOCUMENTS = 5000;
const NO_ENTRIES: ReadonlySet<string> = new Set();

/** A document as Invoicing matches a statement's money out to it; `asked`: the entries of the statement asked about. */
function bankPayable(r: TruckingHaulierInvoiceRecord, asked: ReadonlySet<string>): BankPayableDocument {
  return {
    id: r.id,
    invoiceNumber: r.invoiceNumber,
    haulierCustomerId: r.haulierCustomerId,
    haulierName: r.haulierName,
    creditNote: r.kind === "CREDIT_NOTE",
    issueDate: r.issueDate,
    dueDate: r.dueDate,
    totalGross: r.totalGross,
    currency: r.currency,
    bankAccount: r.bankAccount,
    state: !r.paidOn ? (r.status === "APPROVED" ? "to_pay" : "not_approved") : !r.paidBankEntryId ? "by_hand" : asked.has(r.paidBankEntryId) ? "noted" : "from_bank",
    paidOn: r.paidOn,
    paidBy: r.paidBy ?? "",
    bankEntryId: r.paidBankEntryId,
    paidFrom: r.paidBankEntryId ? (r.paidBankText ?? "") : "",
    version: r.version,
  };
}

/** What a statement's payments name, as paidFromBankNamed looks documents up by it, each once: anything not shaped as a name is left out. */
function bankNames(names: BankDocumentNames | undefined): BankDocumentNames {
  const only = (list: unknown, keep: (x: string) => boolean) => [...new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === "string" && keep(x)) : [])];
  const symbol = (x: string) => /^[1-9]\d{0,9}$/.test(x);
  return { symbols: only(names?.symbols, symbol) };
}
/** At most this many documents in one bank payment. */
const MAX_BANK_ITEMS = 100;

/**
 * Whether an invoice's payment is noted here (Council Review 5, K2): one approved before payments were noted in
 * this system and not marked paid since may have been paid already.
 */
const paymentTracked = (r: Pick<TruckingHaulierInvoiceRecord, "paidOn" | "approvedAt">, since: Date | null) =>
  !!r.paidOn || !r.approvedAt || !since || r.approvedAt >= since;

const targetKey = (kind: HaulierInvoiceTargetKind, id: string) => `${kind}:${id}`;

export const TARGETS_CHANGED = "A trip or delivery of the invoice changed while it was being approved. Reload and try again.";

/** Whether the targets read again are the ones the real cost was planned on (the jobs in any order). */
function sameRealTargets(planned: (RealTarget | null)[], now: (RealTarget | null)[]): boolean {
  const key = (t: RealTarget | null) =>
    t ? JSON.stringify({ ...t, jobs: [...t.jobs].sort((a, b) => a.shipmentId.localeCompare(b.shipmentId) || a.consignmentId.localeCompare(b.consignmentId)) }) : "none";
  return planned.length === now.length && planned.every((t, i) => key(t) === key(now[i]!));
}

/** What a line is matched with that another service answers, read before the haulier's lock: the claims files and the ČNB rate. */
interface Known {
  claims: Map<string, TargetClaims>;
  rate: number | null;
}

/** Whether a line read again under the haulier's lock is priced as it was read before it (its price, a reprice, the expected amount). */
const samePricing = (was: ResolvedLine, now: ResolvedLine | undefined): boolean =>
  !!now && was.priced === now.priced && was.repriced === now.repriced && was.currency === now.currency && round2(was.expected) === round2(now.expected);

/** The claims on approved invoices' trips and deliveries as read now (Owl Council 3, D15); null = the claims files could not be read. */
type ReadClaims = Map<string, TargetClaims> | null;

/** What invoices show beside their own rows, read for a page of them at once. */
interface ReadExtras {
  /** The claims on the trips and deliveries of the approved invoices and the open ones (who gave one up may not approve those) */
  claims: ReadClaims;
  /** What credit notes give back by target ("KIND:id"): approved and still open */
  credited: Map<string, TargetCredits>;
  /** Each invoice's credit notes (not rejected) */
  notes: Map<string, CreditNoteRef[]>;
  /** The POD and open delivery exceptions of what each target delivered, as they are now, by target ("KIND:id") (Test Council S6-01) */
  proofs: Map<string, PodProof[]>;
  /** The sanctions screening of the hauliers with an approved invoice still to pay (Test Council S10-02) */
  screenings: Map<string, ScreeningRead>;
  /** Who raised the price of an open invoice's trips and deliveries after the order went out, by target id (Owl Council 4, K20) */
  raisers: Map<string, string[]>;
  /** Where the invoices the credit notes give back on stand, by id: a credit note says so beside its invoice */
  creditedStanding: Map<string, { status: HaulierInvoiceStatus; paidOn: string | null }>;
}

const NO_EXTRAS: ReadExtras = { claims: new Map(), credited: new Map(), notes: new Map(), proofs: new Map(), screenings: new Map(), raisers: new Map(), creditedStanding: new Map() };

/** The consignments an invoice's lines delivered, each once. */
function proofsOfLines(proofs: Map<string, PodProof[]>, lines: Pick<TruckingHaulierInvoiceLineRecord, "targetKind" | "targetId">[]): PodProof[] {
  const byRef = new Map<string, PodProof>();
  // A consignment may be on two lines: its pick-up run (proven by the gate-in) and its delivery (by the POD) - both are kept.
  for (const l of lines) for (const p of proofs.get(targetKey(l.targetKind, l.targetId)) ?? []) byRef.set(`${p.pickup ? "pickup" : "pod"}:${p.ref}`, p);
  return [...byRef.values()];
}

/**
 * What APPROVED credit notes give back on each target. One only entered and still waiting for a manager gives nothing
 * back yet (Test Council S7-13): it used to clear "credit owed" and "Do not pay yet" at once, the invoice was paid in
 * full, and when the note was rejected the money was owed again on an invoice already paid.
 */
const givenBack = (credited: Map<string, TargetCredits>) => new Map([...credited].map(([key, c]) => [key, round2(c.approved)]));

/** What credit notes entered but not approved yet would give back on each target (said beside the credit owed). */
const waitingBack = (credited: Map<string, TargetCredits>) => new Map([...credited].map(([key, c]) => [key, round2(c.open)]));

/**
 * An approved invoice's lines with their claims now: open in the job's claims file, and owed back - accepted since the
 * approval, less what the line took off and the credit notes given (`credited` by target). Null when not read.
 */
function lineClaimStates(
  lines: TruckingHaulierInvoiceLineRecord[],
  claims: ReadClaims,
  credited: Map<string, number>,
  decision?: { action: string } | null,
  /** What credit notes still waiting for approval would give back, by target (Test Council S7-13) */
  waiting: Map<string, number> = new Map(),
): LineClaimState[] | null {
  if (claims === null) return null;
  return lines.map((l) => {
    const c = claims.get(l.targetId);
    // A claim is in the price's currency: a converted line takes it at its rate.
    const accepted = round2((c?.accepted ?? 0) * (l.rate ?? 1));
    // What was above the expected cost and "claimed back from the haulier" is owed back like an accepted claim (Test Council S11-Q1 (b)).
    const claimedBack = claimedBackOnLine(l, decision);
    return {
      ref: l.targetRef,
      open: c?.open ?? 0,
      openCurrency: l.priceCurrency ?? l.currency,
      owed: creditOwed(round2(accepted + claimedBack), l.claimed, credited.get(targetKey(l.targetKind, l.targetId)) ?? 0),
      currency: l.currency,
      claimedBack,
      waiting: waiting.get(targetKey(l.targetKind, l.targetId)) ?? 0,
    };
  });
}

/** Where a credit note's invoice stands; status null where it was not read (a job's list of invoices, which does not show it). */
const creditedStandingOf = (extras: ReadExtras, id: string): { status: HaulierInvoiceStatus | null; paidOn: string | null } =>
  extras.creditedStanding.get(id) ?? { status: null, paidOn: null };

/**
 * The invoice as shown: an open one with its status and block reasons worked out against the haulier's profile now.
 * A credit note is never blocked by the VAT register and has nothing to pay: nothing is paid on it.
 */
function toInvoice({ invoice: r, lines }: StoredInvoice, profile: HaulierProfile | null, trackingSince: Date | null, extras: ReadExtras = NO_EXTRAS, viewer: Viewer | null = null): HaulierInvoice {
  const credit = r.kind === "CREDIT_NOTE";
  const open = OPEN_STATUSES.includes(r.status);
  const party = identityOf(r);
  const blockReasons = credit ? [] : open ? invoiceBlockReasons(profile, r.bankAccount, party) : r.blockReasons;
  const status = currentStatus(r.status, r.totalNet, lines.map(matchLineOf), blockReasons);
  const claimStates = r.status === "APPROVED" && !credit ? lineClaimStates(lines, extras.claims, givenBack(extras.credited), r.differenceDecision, waitingBack(extras.credited)) : [];
  // An invoice approved before its VAT id and country were kept (trucking migration 0019) is read by those a manager
  // approved the haulier with, not as a Czech payer's for ever (Test Council S7-23); none kept either = the strict reading.
  const payParty = party ? stricterIdentity(party, approvedIdentity(profile)) : approvedIdentity(profile);
  // The POD and the delivery exceptions as they are now, not as on the day the invoice was typed (Test Council S6-01).
  const proofs = credit ? [] : proofsOfLines(extras.proofs, lines);
  // An open invoice's figures were worked out at its save: a claim decided since is said here, not only by Approve refusing it (TRC-2871).
  const claimsMoved = open && !credit && extras.claims ? claimsDecidedSince(lines, extras.claims) : null;
  const savedHolds = [...(r.holdReasons ?? []), ...(claimsMoved ? [claimsMoved] : [])];
  const screening = extras.screenings.get(r.haulierCustomerId);
  // A hit only: a screening that cannot be read just now is asked again at Mark paid, never shown on every invoice (Test Council S10-02).
  const screened = screening && screening !== "unread" ? screeningStop(screening, r.haulierName || "The haulier") : null;
  return {
    id: r.id,
    haulierCustomerId: r.haulierCustomerId,
    haulierName: r.haulierName,
    invoiceNumber: r.invoiceNumber,
    kind: r.kind,
    creditsInvoice: credit && r.creditsInvoiceId ? { id: r.creditsInvoiceId, invoiceNumber: r.creditsInvoiceNumber, ...creditedStandingOf(extras, r.creditsInvoiceId) } : null,
    creditNotes: credit ? [] : (extras.notes.get(r.id) ?? []).map(({ creditsInvoiceId: _of, ...note }) => note),
    issueDate: r.issueDate,
    dueDate: r.dueDate,
    receivedOn: r.receivedOn ?? null,
    statedDueDate: r.statedDueDate ?? null,
    dueDateNote: dueDateNote(r.statedDueDate ?? null, r.dueDate, r.receivedOn ?? null),
    duzp: r.duzp,
    currency: r.currency,
    totalNet: r.totalNet,
    vatAmount: r.vatAmount,
    totalGross: r.totalGross,
    bankAccount: r.bankAccount,
    bankAccountCheck: bankAccountCheck(profile, r.bankAccount),
    lines: lines.map((l) => ({
      id: l.id,
      target: { kind: l.targetKind, id: l.targetId, ref: l.targetRef },
      expected: l.expected,
      claimed: l.claimed,
      invoiced: l.invoiced,
      difference: round2(l.invoiced - l.expected),
      currency: l.currency,
      note: l.note,
      price: l.rate && l.priceCurrency && l.priceExpected !== null ? { currency: l.priceCurrency, expected: l.priceExpected, rate: l.rate } : null,
    })),
    difference: r.difference,
    status,
    blockReasons,
    // An open invoice's POD holds are today's, not the saved ones (Review 3 R3A-1); an approved one's are those of its approval.
    holdReasons: open ? (credit ? savedHolds : withPodHoldsNow(savedHolds, proofs)) : r.status === "APPROVED" ? savedHolds : [],
    payReasons:
      r.status === "APPROVED" && !r.paidOn && !credit
        ? [
            ...paymentReasons(profile, r.bankAccount, payParty, businessDay(new Date())),
            ...claimPayReasons(claimStates),
            ...podPayReasons(proofs, savedHolds),
            ...(screened ? [screened] : []),
            // One approved before the copy and the DUZP were asked for (Test Council S6-09 (b)).
            ...paperPayReasons({ hasCopy: !!r.fileStorageKey, duzp: r.duzp, vatPayer: vatPayer(payParty) }),
          ]
        : [],
    // What a credit note is still to be ENTERED for: a note waiting for approval is entered already, so it counts here.
    creditOwed: (claimStates ?? [])
      .map((c) => ({ ref: c.ref, amount: round2(c.owed - (c.waiting ?? 0)), currency: c.currency as "CZK" | "EUR" }))
      .filter((c) => c.amount > 0),
    approval: r.approvedAt ? { byName: r.approvedBy ?? "", at: r.approvedAt.toISOString(), reason: r.approvalReason ?? "" } : null,
    differenceDecision: r.differenceDecision ?? null,
    pohodaExportedAt: r.pohodaExportedAt ? r.pohodaExportedAt.toISOString() : null,
    pohodaByHand: r.pohodaExportedAt && r.pohodaByHandBy ? { by: r.pohodaByHandBy, reason: r.pohodaByHandReason ?? "" } : null,
    rejection: r.rejectedAt ? { byName: r.rejectedBy ?? "", at: r.rejectedAt.toISOString(), reason: r.rejectReason ?? "" } : null,
    payment: r.paidOn ? { paidOn: r.paidOn, byName: r.paidBy ?? "", at: r.paidAt ? r.paidAt.toISOString() : "", bank: r.paidBankText || null, reason: null } : null,
    paymentTracked: paymentTracked(r, trackingSince),
    // Overdue only once approved (Council Outlay 16, F7); the day sum is the one of lib/businessDate, as in Accounts Payable.
    // ON PURPOSE not Accounts Payable's rule for its own supplier invoices (invoicing supplierInvoice.service), which
    // count as overdue while they still wait for approval (the Accounts Payable council). Do not make the two alike without a decision.
    daysOverdue: r.status === "APPROVED" && !r.paidOn && !credit && paymentTracked(r, trackingSince) ? daysOverdue(r.dueDate, businessDay(new Date())) : 0,
    fileName: r.fileName,
    createdAt: r.createdAt.toISOString(),
    createdBy: r.createdBy,
    version: r.version,
    permissions: permissionsOf(viewer, { invoice: r, lines }, status, profile, extras),
  };
}

/** Who reads the invoice: what they may do with it is said beside it. */
type Viewer = Pick<Actor, "userID" | "role">;

/**
 * Why the viewer may not approve the document, as approve() refuses them: not a manager, or four eyes - who entered or
 * saved it, who last changed the haulier's bank accounts, who gave up a claim on its trips in the job's claims file (an
 * invoice's only: a credit note is refused to its savers alone). What holds or blocks the document is said beside it, for
 * everyone, not here. `claims` null: the claims files could not be read - approve() reads them again and decides.
 */
function approveRefusalOf(viewer: Viewer, { invoice: r, lines }: StoredInvoice, profile: HaulierProfile | null, { claims, raisers }: Pick<ReadExtras, "claims" | "raisers">): string | null {
  if (!isManager(viewer.role)) return APPROVE_MANAGERS_ONLY;
  if (!viewer.userID) return null;
  if (savers(r).includes(viewer.userID)) return FOUR_EYES;
  if (r.kind === "CREDIT_NOTE") return null;
  if (viewer.userID === profile?.bankAccountsChangedByUserId) return FOUR_EYES;
  const given = lines.map((l) => ({ ref: l.targetRef, givenUp: claims?.get(l.targetId)?.givenUp ?? 0, givenUpBy: claims?.get(l.targetId)?.givenUpBy ?? [] }));
  return claimGivenUpRefusal(viewer.userID, given) ?? priceRaisedRefusal(viewer.userID, lines.map((l) => ({ ref: l.targetRef, raisedBy: raisers.get(l.targetId) ?? [] })));
}

/** What the viewer may do with the document: approve it while it waits for a manager, and none of the rules above stops them. */
function permissionsOf(viewer: Viewer | null, stored: StoredInvoice, status: HaulierInvoiceStatus, profile: HaulierProfile | null, extras: Pick<ReadExtras, "claims" | "raisers">): HaulierInvoicePermissions {
  if (!viewer) return { canApprove: false, approveRefusal: null };
  const approveRefusal = approveRefusalOf(viewer, stored, profile, extras);
  return { canApprove: !approveRefusal && APPROVABLE.includes(status), approveRefusal };
}

/** At most this many invoices are handed to Accounts Payable at once (and handed when it does not say). */
const MAX_FACTS = 1000;
/** At most this many open invoices are read to work their status out when only some open statuses are asked for. */
const MAX_OPEN_READ = 10_000;
/** What a partner delivery's line ref adds to the consignment ref ("TCZ… partner delivery"). */
const PARTNER_SUFFIX = partnerLegRef("");

/** A whole number from `min` to `max`; `fallback` when not given. */
function wholeIn(value: unknown, min: number, max: number, fallback: number, what: string): number {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw bad(`${what} must be a whole number from ${min} to ${max}`);
  return value;
}

/** The invoice as Accounts Payable reads it: what it owes and where it stands, its lines only added up. A credit note's amounts below 0. */
function toFact(inv: HaulierInvoice): HaulierInvoiceFact {
  // The bare trip / consignment refs (LCZ…, TCZ…), each once, so Finance can find them in Trucking.
  const refs = [...new Set(inv.lines.map((l) => (l.target.ref.endsWith(PARTNER_SUFFIX) ? l.target.ref.slice(0, -PARTNER_SUFFIX.length) : l.target.ref)).filter(Boolean))];
  const sign = inv.kind === "CREDIT_NOTE" ? -1 : 1;
  return {
    id: inv.id,
    haulierCustomerId: inv.haulierCustomerId,
    haulierName: inv.haulierName,
    invoiceNumber: inv.invoiceNumber,
    kind: inv.kind,
    creditsInvoiceNumber: inv.creditsInvoice?.invoiceNumber ?? "",
    issueDate: inv.issueDate,
    dueDate: inv.dueDate,
    duzp: inv.duzp,
    currency: inv.currency,
    net: round2(sign * inv.totalNet),
    vat: round2(sign * inv.vatAmount),
    gross: round2(sign * inv.totalGross),
    status: inv.status,
    blockReasons: inv.blockReasons,
    payReasons: inv.payReasons,
    approvedAt: inv.approval?.at ?? null,
    approvedBy: inv.approval?.byName ?? "",
    rejectedAt: inv.rejection?.at ?? null,
    rejectReason: inv.rejection?.reason ?? "",
    paidOn: inv.payment?.paidOn ?? null,
    paidBy: inv.payment?.byName ?? "",
    paymentTracked: inv.paymentTracked,
    daysOverdue: inv.daysOverdue,
    claimed: round2(inv.lines.reduce((sum, l) => sum + l.claimed, 0)),
    refs,
    createdAt: inv.createdAt,
  };
}

/** The day an invoice was paid as sent: a real calendar date, YYYY-MM-DD. */
function paidOnDay(value: unknown): string {
  const day = typeof value === "string" ? value.trim() : "";
  if (!isRealYmd(day)) throw APIError.invalidArgument("The day it was paid must be a date (YYYY-MM-DD)");
  return day;
}

/** Who entered or saved the invoice (and `also`, saving it now): none of them may approve its payment. */
const savers = (inv: Pick<TruckingHaulierInvoiceRecord, "createdByUserId" | "enteredByUserIds">, also?: string): string[] =>
  [...new Set([inv.createdByUserId, ...inv.enteredByUserIds, also].filter((id): id is string => !!id))];

/** A hold while the haulier's sanctions screening found a (possible) match or cannot be read (Owl Council 3, C7). */
async function screeningHolds(haulierId: string, name: string): Promise<string[]> {
  const stop = screeningStop((await screeningsOf([haulierId])).get(haulierId), name || "The haulier");
  return stop ? [stop] : [];
}

/** How many open invoices waitingForApproval reads: the longest entered ones, when there are more. */
const MAX_WAITING = 1000;

/** A document that needs a manager's approval, as waitingForApproval says it. */
export interface HaulierInvoiceWaiting {
  invoice: HaulierInvoice;
  /** What stops every manager for now - its papers, the haulier's screening, an open claim - or null */
  first: string | null;
  /** Four eyes: why this person may not approve it, or null */
  refusalFor: (person: { userId: string; role: string }) => string | null;
}

class HaulierInvoiceService {
  /** The haulier's name in the Customer Database; not found when it is not a live haulier there. */
  /** The haulier's name and VAT party; notFound when the customer is not a live haulier. */
  private async haulier(customerId: string): Promise<{ name: string; party: HaulierVatParty }> {
    if (typeof customerId !== "string" || !isUuid(customerId)) throw APIError.notFound("Haulier not found");
    const { hauliers } = await customers._internalHaulierList({ ids: [customerId] });
    const found = hauliers.find((h) => h.id === customerId);
    if (!found) throw APIError.notFound("Haulier not found");
    return { name: found.companyName, party: { dic: found.dic, country: found.country } };
  }

  /**
   * The haulier's VAT party for a later save. Null - held for a manager, never approved by itself -
   * when the haulier is no longer in the Customer Database; a Customer Database that does not answer
   * refuses the save, as on create, rather than skip the VAT check.
   */
  private async vatParty(customerId: string): Promise<HaulierVatParty | null> {
    try {
      return (await this.haulier(customerId)).party;
    } catch (err) {
      if (err instanceof APIError && err.code === ErrCode.NotFound) return null;
      log.warn(err, "trucking: haulier VAT party not read", { customerId });
      throw APIError.unavailable("The haulier's VAT details could not be read from the Customer Database: try again in a moment");
    }
  }

  private async profile(companyId: string, customerId: string): Promise<HaulierProfile | null> {
    const stored = await haulierRepository.find(companyId, customerId);
    if (!stored) return null;
    const profile = toProfile(stored);
    // The bank-change hold names the user, not the login e-mail the Customer Database keeps (TRC-2158, TRC-2795);
    // the stored text stays when the name cannot be read.
    if (!profile.bankAccountsChangedAt || !profile.bankAccountsChangedByUserId) return profile;
    const name = await userName(profile.bankAccountsChangedByUserId);
    return name ? { ...profile, bankAccountsChangedBy: name } : profile;
  }

  /**
   * The claims on these invoices' trips and deliveries as they stand now (D15), read in one go; null when the claims files
   * could not be read (an approved invoice then says so before it is paid, never fails to show).
   */
  private async readClaims(companyId: string, stored: StoredInvoice[]): Promise<ReadClaims> {
    const targets = stored.flatMap((s) => s.lines.map((l) => ({ kind: l.targetKind, id: l.targetId })));
    if (!targets.length) return new Map();
    try {
      return await haulierClaims.claimsFor(companyId, targets);
    } catch (err) {
      log.warn(err, "trucking: the claims of haulier invoices were not read");
      return null;
    }
  }

  /** What a page of invoices shows beside their own rows: the approved ones' claims and credit notes, each invoice's credit notes. */
  private async readExtras(companyId: string, stored: StoredInvoice[]): Promise<ReadExtras> {
    const approved = stored.filter((s) => s.invoice.status === "APPROVED" && s.invoice.kind === "INVOICE");
    const targets = approved.flatMap((s) => s.lines.map((l) => ({ kind: l.targetKind, id: l.targetId })));
    const invoices = stored.filter((s) => s.invoice.kind === "INVOICE").map((s) => s.invoice.id);
    // What a payment still waits for is read for the invoices not paid yet: the open ones (their holds) and the
    // approved ones (their "Do not pay yet"), for the whole page at once (Test Council S6-01, S10-02).
    const unpaid = approved.filter((s) => !s.invoice.paidOn);
    const proven = stored.filter((s) => s.invoice.kind === "INVOICE" && !s.invoice.paidOn && (s.invoice.status === "APPROVED" || OPEN_STATUSES.includes(s.invoice.status)));
    // The open ones' claims too: a manager who gave one of them up may not approve the invoice (Test Council S7-02).
    const claimed = stored.filter((s) => s.invoice.kind === "INVOICE" && (s.invoice.status === "APPROVED" || OPEN_STATUSES.includes(s.invoice.status)));
    const asked = stored.filter((s) => s.invoice.kind === "INVOICE" && OPEN_STATUSES.includes(s.invoice.status)).flatMap((s) => s.lines);
    const idsOf = (kind: ClaimTargetKind) => [...new Set(asked.filter((l) => l.targetKind === kind).map((l) => l.targetId))];
    const creditedIds = [...new Set(stored.flatMap((s) => (s.invoice.kind === "CREDIT_NOTE" && s.invoice.creditsInvoiceId ? [s.invoice.creditsInvoiceId] : [])))];
    const [claims, credited, notes, proofs, screenings, trips, legs, standing] = await Promise.all([
      this.readClaims(companyId, claimed),
      haulierInvoiceRepository.creditsFor(companyId, targets),
      haulierInvoiceRepository.creditNotesOf(companyId, invoices),
      this.proofsOf(companyId, proven.flatMap((s) => s.lines.map((l) => ({ kind: l.targetKind, id: l.targetId })))),
      screeningsOf([...new Set(unpaid.map((s) => s.invoice.haulierCustomerId))]),
      tripRepository.findMany(companyId, idsOf("TRIP")),
      legRepository.findMany(companyId, idsOf("PARTNER_LEG")),
      haulierInvoiceRepository.standingOf(companyId, creditedIds),
    ]);
    const raisers = new Map([...trips, ...legs].map((x) => [x.id, x.buyRaisedByUserIds ?? []] as const));
    const notesOf = new Map<string, CreditNoteRef[]>();
    for (const n of notes) notesOf.set(n.creditsInvoiceId, [...(notesOf.get(n.creditsInvoiceId) ?? []), n]);
    const creditedStanding = new Map(standing.map((x) => [x.id, { status: x.status, paidOn: x.paidOn }] as const));
    return { claims, credited, notes: notesOf, proofs, screenings, raisers, creditedStanding };
  }

  /** One stored invoice as `actor` is shown it now, with its haulier's profile, its claims and its credit notes. */
  private async shownOne(actor: Actor, stored: StoredInvoice): Promise<HaulierInvoice> {
    const companyId = actor.companyID;
    const [profile, since, extras, paidEvent] = await Promise.all([
      this.profile(companyId, stored.invoice.haulierCustomerId),
      haulierInvoiceRepository.paymentTrackingSince(),
      this.readExtras(companyId, [stored]),
      stored.invoice.paidOn ? lastInvoicePaidEvent(companyId, stored.invoice.haulierCustomerId, stored.invoice.id) : null,
    ]);
    const shown = toInvoice(stored, profile, since, extras, actor);
    // The Mark paid dialog promises that the invoice keeps the reason it was paid all the same.
    return shown.payment ? { ...shown, payment: { ...shown.payment, reason: paidEvent?.payload.reason || null } } : shown;
  }

  async load(companyId: string, id: string): Promise<StoredInvoice> {
    const found = typeof id === "string" && isUuid(id) ? await haulierInvoiceRepository.find(companyId, id) : null;
    if (!found) throw APIError.notFound("Haulier invoice not found");
    return found;
  }

  // ---- targets ----------------------------------------------------------------------------------

  /**
   * Each line's trip or partner delivery: the haulier's, done, priced in the invoice's currency - or in EUR on a CZK invoice,
   * turned into CZK at the ČNB rate of `rateDay` (Owl Council 3, F7); expected = cost − claims accepted.
   */
  private async resolve(
    companyId: string,
    haulierId: string,
    currency: "CZK" | "EUR",
    lines: HaulierInvoiceLineInput[],
    rateDay: string,
    /** Read before a transaction by its caller: the claims files (Shipments) and the ČNB rate are not asked under a lock (services/lockOrder.ts) */
    known?: Known,
    /**
     * The transaction holding the haulier's invoice lock: the trips and deliveries are read in it, as they are now - every
     * change of what an invoice is matched against takes that lock first. No other service is asked then: a rate not
     * `known` is none, and the line is then not what was read before the lock.
     */
    reader?: Tx,
  ): Promise<ResolvedLine[]> {
    const tripIds = lines.filter((l) => l.targetKind === "TRIP").map((l) => l.targetId);
    const legIds = lines.filter((l) => l.targetKind === "PARTNER_LEG").map((l) => l.targetId);
    const [trips, legs] = await Promise.all([tripRepository.findMany(companyId, tripIds, reader), legRepository.findMany(companyId, legIds, reader)]);
    const consignments = await consignmentRepository.findMany(companyId, [...new Set(legs.map((l) => l.consignmentId))], reader);
    const tripOf = new Map(trips.map((t) => [t.id, t]));
    const legOf = new Map(legs.map((l) => [l.id, l]));
    const consignmentOf = new Map(consignments.map((c) => [c.id, c]));
    const claims = known?.claims ?? (await haulierClaims.claimsFor(companyId, lines.map((l) => ({ kind: l.targetKind, id: l.targetId }))));

    const read = lines.map((input, i) => {
      const n = i + 1;
      let ref: string;
      let buy: PriceSnapshot | null;
      let repriced: boolean;
      let raisedBy: string[];
      let proof: ResolvedLine["proof"];
      if (input.targetKind === "TRIP") {
        const t = tripOf.get(input.targetId);
        if (!t) throw bad(`Line ${n}: trip not found`);
        ref = t.ref;
        if (t.haulierCustomerId !== haulierId) throw bad(`Line ${n}: trip ${ref} was run by another haulier`);
        // A cancelled trip is invoiced for its cancellation charge only (Owl Council 3, R7 · H6).
        if (!invoiceableCancelled(t) && (t.cancelledAt || t.status !== "DONE")) throw bad(`Line ${n}: trip ${ref} is not done`);
        buy = chargedPrice(t);
        repriced = !!t.buyRepricedAt;
        raisedBy = t.buyRaisedByUserIds ?? [];
        proof = { tripKind: t.kind };
      } else {
        const l = legOf.get(input.targetId);
        const c = l ? consignmentOf.get(l.consignmentId) : undefined;
        if (!l || !c || l.kind !== "DELIVERY" || l.tripId) throw bad(`Line ${n}: partner delivery not found`);
        ref = `${c.ref} partner delivery`;
        if (l.haulierCustomerId !== haulierId) throw bad(`Line ${n}: ${ref} was made by another haulier`);
        if (c.cancelledAt || l.status !== "DONE") throw bad(`Line ${n}: ${ref} is not delivered`);
        buy = l.buy;
        repriced = !!l.buyRepricedAt;
        raisedBy = l.buyRaisedByUserIds ?? [];
        proof = { consignmentId: c.id };
      }
      if (!buy) throw bad(`Line ${n}: ${ref} has no price to match against`);
      // An EUR price may be invoiced in CZK (the haulier's own currency); a CZK price never in EUR.
      if (buy.currency !== currency && !(currency === "CZK" && buy.currency === "EUR")) throw bad(`Line ${n}: ${ref} is priced in ${buy.currency}; enter it on a ${buy.currency} invoice`);
      return { input, ref, buy, repriced, raisedBy, proof };
    });
    const rate = read.some((r) => r.buy.currency !== currency) ? (known?.rate ?? (reader ? null : await this.czkRate(rateDay))) : null;
    return read.map(({ input, ref, buy, repriced, raisedBy, proof }) => {
      const priced = JSON.stringify([buy.currency, buy.total, buy.lines.map((l) => [l.code, l.amount])]);
      // Only an accepted claim is taken off; an open one holds the payment (D15). Both in the price's currency.
      const accepted = round2(claims.get(input.targetId)?.accepted ?? 0);
      const openClaims = round2(claims.get(input.targetId)?.open ?? 0);
      const claimsGivenUp = round2(claims.get(input.targetId)?.givenUp ?? 0);
      const claimsGivenUpBy = claims.get(input.targetId)?.givenUpBy ?? [];
      const expectedInPrice = round2(buy.total - accepted);
      if (buy.currency === currency || !rate) {
        return { input, ref, cost: buy.total, claimed: accepted, expected: expectedInPrice, currency: buy.currency, buyTotal: buy.total, priced, repriced, raisedBy, proof, openClaims, claimsGivenUp, claimsGivenUpBy, price: null };
      }
      return {
        input,
        ref,
        cost: round2(buy.total * rate),
        claimed: round2(accepted * rate),
        expected: round2(expectedInPrice * rate),
        currency,
        buyTotal: buy.total,
        priced,
        repriced,
        raisedBy,
        proof,
        openClaims,
        claimsGivenUp,
        claimsGivenUpBy,
        price: { currency: "EUR" as const, expected: expectedInPrice, rate },
      };
    });
  }

  /** The ČNB rate a CZK invoice turns an EUR price into CZK at (of `day`); unavailable when it cannot be read. */
  private async czkRate(day: string): Promise<number> {
    const rate = await eurRate(day).catch((err: unknown) => {
      log.warn(err, "trucking: the ČNB rate for a haulier invoice was not read", { day });
      return null;
    });
    if (!rate) throw APIError.unavailable(`The ČNB rate of ${day} could not be read: an EUR price is turned into CZK at it. Try again in a moment`);
    return rate.rate;
  }

  /**
   * What the lines' payment waits for (Owl Council 3, D12): the POD of each consignment a line's
   * target delivered - an FTL trip's one, an LTL delivery run's, a partner delivery's - in and checked
   * by our team, and none of their delivery exceptions open. A pick-up run ends at our warehouse: it
   * waits for the warehouse's gate-in of every consignment it carried, never for the haulier's own
   * "Arrived" (Test Council S6-02). A line haul cannot leave before the gate-in and waits for nothing here.
   */
  private async proofHolds(companyId: string, resolved: ResolvedLine[]): Promise<string[]> {
    const lines = resolved.map((r) => ({ targetKind: r.input.targetKind, targetId: r.input.targetId }));
    return podHolds(proofsOfLines(await this.proofsOf(companyId, lines.map((l) => ({ kind: l.targetKind, id: l.targetId }))), lines));
  }

  /**
   * The consignments each of these trips and partner deliveries delivered - an FTL trip's one, an LTL delivery
   * run's, a partner delivery's - with their POD and open delivery exceptions as they are now, by target
   * ("KIND:id"). Read for many invoices at once: the proof is looked at again when an invoice is shown, approved
   * and paid, not only on the day it was typed (Test Council S6-01).
   */
  private async proofsOf(companyId: string, targets: { kind: HaulierInvoiceTargetKind; id: string }[]): Promise<Map<string, PodProof[]>> {
    const tripIds = [...new Set(targets.filter((t) => t.kind === "TRIP").map((t) => t.id))];
    const legIds = [...new Set(targets.filter((t) => t.kind === "PARTNER_LEG").map((t) => t.id))];
    if (!tripIds.length && !legIds.length) return new Map();
    const [trips, partnerLegs] = await Promise.all([tripRepository.findMany(companyId, tripIds), legRepository.findMany(companyId, legIds)]);
    const ftl = trips.filter((t) => t.kind === "FTL").map((t) => t.id);
    const deliveryRuns = trips.filter((t) => t.kind === "DELIVERY_RUN").map((t) => t.id);
    // Only a live pick-up run is read: a cancelled one is never invoiced as a run.
    const pickupRuns = trips.filter((t) => t.kind === "PICKUP_RUN" && !t.cancelledAt).map((t) => t.id);
    const runs = [...deliveryRuns, ...pickupRuns];
    const [ftlConsignments, runLegs] = await Promise.all([
      consignmentRepository.findByTrips(companyId, ftl),
      runs.length ? legRepository.forTrips(companyId, runs) : Promise.resolve([]),
    ]);
    const delivered = new Map<string, Set<string>>();
    const add = (key: string, consignmentId: string) => delivered.set(key, (delivered.get(key) ?? new Set<string>()).add(consignmentId));
    for (const c of ftlConsignments) if (c.tripId) add(targetKey("TRIP", c.tripId), c.id);
    for (const l of runLegs) if (l.kind === "DELIVERY" && l.tripId) add(targetKey("TRIP", l.tripId), l.consignmentId);
    for (const l of partnerLegs) add(targetKey("PARTNER_LEG", l.id), l.consignmentId);
    // What each pick-up run brought to our warehouse (Test Council S6-02): proven by the gate-in, not by a POD.
    const pickedUp = runLegs.filter((l) => l.kind === "PICKUP" && !!l.tripId && pickupRuns.includes(l.tripId));
    const known = new Map(ftlConsignments.map((c) => [c.id, c]));
    const others = [...new Set([...[...delivered.values()].flatMap((ids) => [...ids]), ...pickedUp.map((l) => l.consignmentId)])].filter((id) => !known.has(id));
    for (const c of others.length ? await consignmentRepository.findMany(companyId, others) : []) known.set(c.id, c);
    const live = [...known.values()].filter((c) => !c.cancelledAt);
    if (!live.length) return new Map();
    const [open, openOnPickups, withFile] = await Promise.all([
      exceptionRepository.openCounts(companyId, live.map((c) => c.id)),
      exceptionRepository.openOnLegs(companyId, pickedUp.map((l) => l.id)),
      // Which of them have a POD file on record: a manager's stamp without one holds the invoice (Test Council S6-Q2 (c)).
      truckingDocumentRepository.withPod(companyId, live.filter((c) => c.podReceivedAt).map((c) => c.id)),
    ]);
    const liveOf = new Map(live.map((c) => [c.id, c]));
    const proofOf = new Map(
      live.map((c): [string, PodProof] => [
        c.id,
        { ref: c.ref, podReceivedAt: c.podReceivedAt, podCheckedAt: c.podCheckedAt, openExceptions: open.get(c.id) ?? 0, noFile: !!c.podReceivedAt && !withFile.has(c.id) },
      ]),
    );
    const out = new Map([...delivered].map(([key, ids]): [string, PodProof[]] => [key, [...ids].flatMap((id) => proofOf.get(id) ?? [])]));
    for (const l of pickedUp) {
      const c = liveOf.get(l.consignmentId);
      if (!c) continue;
      const key = targetKey("TRIP", l.tripId!);
      out.set(key, [...(out.get(key) ?? []), { ref: c.ref, podReceivedAt: c.podReceivedAt, podCheckedAt: c.podCheckedAt, openExceptions: openOnPickups.get(l.id) ?? 0, pickup: { gateInAt: c.gateInAt } }]);
    }
    return out;
  }

  /** The jobs sharing a target's cost and its price (for the real cost on approval). */
  private async realTarget(companyId: string, kind: HaulierInvoiceTargetKind, id: string, reader?: Tx): Promise<RealTarget | null> {
    if (kind === "PARTNER_LEG") {
      const leg = await legRepository.find(companyId, id, reader);
      if (!leg?.buy) return null;
      const [c] = await consignmentRepository.findMany(companyId, [leg.consignmentId], reader);
      return { kind, id, tripKind: null, ref: partnerLegRef(c?.ref ?? ""), buy: leg.buy, jobs: c ? [{ shipmentId: c.shipmentId, consignmentId: c.id, weight: 1, internal: c.internal }] : [] };
    }
    const trip = await tripRepository.find(companyId, id, reader);
    if (!trip) return null;
    if (trip.kind === "FTL") {
      // A cancelled trip's charge goes to the job of the booking it carried; a return's extra line with the price (R7 · H6).
      const price = chargedPrice(trip);
      if (!price) return null;
      const bookingId = trip.cancelledAt ? (trip.charges?.consignmentId ?? trip.cancelledConsignmentId) : null;
      const c = bookingId ? ((await consignmentRepository.findMany(companyId, [bookingId], reader))[0] ?? null) : await consignmentRepository.findByTrip(companyId, trip.id, reader);
      return { kind, id, tripKind: "FTL", ref: trip.ref, buy: price, jobs: c ? [{ shipmentId: c.shipmentId, consignmentId: c.id, weight: 1, internal: c.internal }] : [] };
    }
    if (!trip.buy) return null;
    // LTL: each job weighs its part of the estimate (Σ its legs' cost shares).
    const legs = await legRepository.forTrips(companyId, [trip.id], reader);
    const consignments = await consignmentRepository.findMany(companyId, [...new Set(legs.map((l) => l.consignmentId))], reader);
    const byId = new Map(consignments.filter((c) => !c.cancelledAt).map((c) => [c.id, c]));
    const jobs = new Map<string, TargetJob>();
    for (const l of legs) {
      const c = byId.get(l.consignmentId);
      if (!c) continue;
      const job = jobs.get(c.shipmentId) ?? { shipmentId: c.shipmentId, consignmentId: c.id, weight: 0, internal: c.internal };
      job.weight = round2(job.weight + (l.costShareCzk ?? 0));
      jobs.set(c.shipmentId, job);
    }
    return { kind, id, tripKind: trip.kind, ref: trip.ref, buy: trip.buy, jobs: [...jobs.values()] };
  }

  /** Each line's target as the real cost is planned on it (null when it has no price); `reader`: read in that transaction. */
  private realTargets(companyId: string, lines: Pick<TruckingHaulierInvoiceLineRecord, "targetKind" | "targetId">[], reader?: Tx): Promise<(RealTarget | null)[]> {
    return Promise.all(lines.map((l) => this.realTarget(companyId, l.targetKind, l.targetId, reader)));
  }

  /**
   * The real cost of an approved invoice's lines: per line, the allocations (written on the line)
   * and the outbox rows owed to Road Department jobs. The jobs' departments are read first (from
   * Shipments: call it before the transaction). `known`: the lines' targets when already read.
   */
  private async planReal(
    companyId: string,
    invoice: Pick<TruckingHaulierInvoiceRecord, "currency" | "invoiceNumber">,
    lines: Pick<TruckingHaulierInvoiceLineRecord, "id" | "targetKind" | "targetId" | "invoiced">[],
    actor: Actor,
    known?: (RealTarget | null)[],
  ) {
    const targets = known ?? (await this.realTargets(companyId, lines));
    const shipmentIds = [...new Set(targets.flatMap((t) => t?.jobs.map((j) => j.shipmentId) ?? []))];
    const { shipments: jobs } = shipmentIds.length ? await shipments._internalShipmentBasics({ ids: shipmentIds }) : { shipments: [] };
    const departmentOf = new Map(jobs.map((j) => [j.id, j.department]));
    // Each job's side as its consignment froze it at the POD (decision 8): the estimate's side too, so
    // the real cost replaces the estimate where it is - not wherever the job's department is today.
    const internalOf = new Map(targets.flatMap((t) => t?.jobs.filter((j) => j.internal !== undefined).map((j) => [j.shipmentId, j.internal!] as const) ?? []));
    const plans = lines.map((line, n) => {
      const t = targets[n];
      if (!t) return { lineId: line.id, allocations: [], owed: [] as TruckingOutboxInput[] };
      const { allocations, pushes } = realCosts(
        t,
        line.invoiced,
        invoice.currency,
        invoice.invoiceNumber,
        (shipmentId) => internalOf.get(shipmentId) ?? isInternalDepartment(departmentOf.get(shipmentId)),
        (shipmentId) => departmentOf.has(shipmentId),
      );
      const owed = pushes.map(
        (p): TruckingOutboxInput => ({
          consignmentId: p.consignmentId,
          shipmentId: p.shipmentId,
          kind: "real_costs",
          payload: p.payload,
          actingUserId: actor.userID,
          actingRole: actor.role,
        }),
      );
      return { lineId: line.id, allocations, owed };
    });
    return plans;
  }

  /** Writes the real cost of an approved invoice in its transaction; answers the consignments owed a delivery. */
  private async writeReal(tx: Tx, companyId: string, plans: Awaited<ReturnType<HaulierInvoiceService["planReal"]>>, lines: TruckingHaulierInvoiceLineRecord[]): Promise<string[]> {
    const owed: TruckingOutboxInput[] = [];
    for (const [n, plan] of plans.entries()) {
      const line = lines[n];
      if (!line) continue;
      await haulierInvoiceRepository.setAllocations(tx, companyId, line.id, plan.allocations);
      owed.push(...plan.owed);
    }
    await truckingOutboxRepository.enqueue(tx, companyId, owed);
    return [...new Set(owed.map((o) => o.consignmentId))];
  }

  private async deliver(consignmentIds: string[]): Promise<void> {
    for (const id of consignmentIds) await deliverDue(id);
  }

  // ---- saving -----------------------------------------------------------------------------------

  /**
   * A save's lines resolved before its transaction, with what they were matched with that another service answers (the
   * claims files, the ČNB rate of a converted line): handed to assertFree, which reads the lines again under the lock.
   */
  private async resolveToSave(companyId: string, haulierId: string, clean: CleanInvoice): Promise<{ resolved: ResolvedLine[]; known: Known }> {
    const claims = await haulierClaims.claimsFor(companyId, clean.lines.map((l) => ({ kind: l.targetKind, id: l.targetId })));
    const resolved = await this.resolve(companyId, haulierId, clean.currency, clean.lines, rateDayOf(clean), { claims, rate: null });
    return { resolved, known: { claims, rate: resolved.find((r) => r.price)?.price?.rate ?? null } };
  }

  /**
   * The checks a save must pass in its transaction (haulier locked - a manager's reprice, the trip's charges and extras
   * and a partner's price all take the same lock first): no duplicate number, no target on another live invoice, and
   * each line's trip or delivery read again under the lock - priced, repriced or cancelled since it was read, the save
   * was judged on what is no longer so, and is refused to be made again. `known`: the claims and the rate it was
   * matched with (no other service is asked under the lock).
   */
  private async assertFree(tx: Tx, companyId: string, haulierId: string, clean: CleanInvoice, resolved: ResolvedLine[], known: Known, exceptId?: string): Promise<void> {
    await haulierInvoiceRepository.lockHaulier(tx, companyId, haulierId);
    const now = await this.resolve(companyId, haulierId, clean.currency, clean.lines, rateDayOf(clean), known, tx);
    const moved = resolved.find((r, n) => !samePricing(r, now[n]));
    if (moved) throw APIError.aborted(`The price of ${moved.ref} was changed meanwhile. Reload and try again.`);
    const dup = await haulierInvoiceRepository.findByNumber(tx, companyId, haulierId, clean.invoiceNumberKey, exceptId);
    if (dup) throw APIError.alreadyExists(`Invoice ${dup.invoiceNumber} of this haulier is already entered`);
    const uses = await haulierInvoiceRepository.targetUses(
      companyId,
      clean.lines.map((l) => ({ kind: l.targetKind, id: l.targetId })),
      exceptId,
      tx,
    );
    if (uses.length) {
      const refOf = new Map(resolved.map((r) => [targetKey(r.input.targetKind, r.input.targetId), r.ref]));
      const u = uses[0]!;
      throw APIError.alreadyExists(`${refOf.get(targetKey(u.targetKind, u.targetId)) ?? "A trip"} is already on invoice ${u.invoiceNumber}`);
    }
  }

  private lineValues(resolved: ResolvedLine[]): LineValues[] {
    return resolved.map((r) => ({
      targetKind: r.input.targetKind,
      targetId: r.input.targetId,
      targetRef: r.ref,
      expected: r.expected,
      claimed: r.claimed,
      invoiced: r.input.invoiced,
      currency: r.currency,
      note: r.input.note,
      live: true,
      allocations: [],
      priceCurrency: r.price?.currency ?? null,
      priceExpected: r.price?.expected ?? null,
      rate: r.price?.rate ?? null,
    }));
  }

  /** Stores an uploaded copy of the invoice (PDF or photo, 10 MB) in the trucking documents bucket. */
  private async storeFile(companyId: string, fileName: unknown, fileBase64: unknown): Promise<{ file: CheckedFile; key: string } | null> {
    if (fileBase64 === undefined || fileBase64 === null || fileBase64 === "") return null;
    const file = checkUpload(fileName, fileBase64, true);
    const key = `${companyId}/haulier-invoices/${randomUUID()}`;
    await truckingDocumentBucket.upload(key, file.bytes, { contentType: file.contentType });
    return { file, key };
  }

  /** Removes a stored copy whose save failed (best effort: a leftover is only logged). */
  private async dropFile(stored: { key: string } | null): Promise<void> {
    if (!stored) return;
    await truckingDocumentBucket.remove(stored.key).catch((err: unknown) => log.warn(err, "trucking: an unsaved haulier invoice copy was not removed", { key: stored.key }));
  }

  /** Runs a save; the copy stored for it is removed when the save fails. */
  private async keepingFile<T>(stored: { key: string } | null, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      await this.dropFile(stored);
      throw err;
    }
  }

  private fileValues(stored: { file: CheckedFile; key: string } | null) {
    if (!stored) return {};
    return {
      fileName: stored.file.fileName,
      fileContentType: stored.file.contentType,
      fileSizeBytes: stored.file.bytes.length,
      fileSha256: stored.file.sha256,
      fileStorageKey: stored.key,
    };
  }

  private async event(tx: Tx, companyId: string, actor: Actor, by: string, kind: TruckingEventKind, invoice: TruckingHaulierInvoiceRecord, summary: string, reason?: string, answer?: string, facts: Record<string, unknown> = {}) {
    await appendEvent(tx, companyId, {
      kind,
      customerId: invoice.haulierCustomerId,
      byUserId: actor.userID || null,
      byName: by,
      payload: {
        changes: {},
        reason,
        summary,
        facts: { invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, status: invoice.status, difference: invoice.difference, ...facts },
        // A manager's own answer, not an automatic approval: told to who entered it (Council Outlay 16, D15).
        ...(answer ? { answer: answerOf(`${docWord(invoice)} ${answer} · ${invoice.invoiceNumber}`, `/trucking/haulier-invoices/${invoice.id}`, savers(invoice), actor.userID) } : {}),
      },
    });
  }

  /**
   * The status and figures of a save, worked out against the haulier's profile now. `enteredBy`:
   * the users entering or saving it (an exact match they could have arranged waits for a manager).
   */
  private assess(
    profile: HaulierProfile | null,
    clean: CleanInvoice,
    resolved: ResolvedLine[],
    enteredBy: (string | null)[],
    party: HaulierVatParty | null,
    proofHolds: string[],
  ) {
    const blockReasons = invoiceBlockReasons(profile, clean.bankAccount, party);
    const vatCheck = vatCheckRefusal(profile?.vatCheckedAt ?? null, clean.duzp, businessDay(new Date()), party);
    const holdReasons = [
      ...(vatCheck ? [vatCheck] : []),
      ...autoApprovalHolds(profile, enteredBy, new Date(), resolved.filter((r) => r.repriced).map((r) => r.ref)),
      ...vatRegimeHolds(party, clean.vatAmount, clean.totalNet, clean.currency),
      ...proofHolds,
      ...claimHolds(resolved.map((r) => ({ ref: r.ref, open: r.openClaims, currency: r.price?.currency ?? r.currency }))),
      ...claimGivenUpHolds(resolved.map((r) => ({ ref: r.ref, givenUp: r.claimsGivenUp, currency: r.price?.currency ?? r.currency }))),
    ];
    const match = matchInvoice(
      clean.totalNet,
      resolved.map((r) => ({ expected: r.expected, invoiced: r.input.invoiced, tolerance: r.price ? CONVERTED_TOLERANCE_CENTS : 0 })),
      blockReasons,
      holdReasons,
    );
    return { blockReasons, holdReasons, match, published: profile ? bankAccountCheck(profile, clean.bankAccount).published : null };
  }

  private autoApproval(status: HaulierInvoiceStatus, actor: Actor) {
    if (status !== "APPROVED") return { approvedAt: null, approvedByUserId: null, approvedBy: null, approvalReason: null };
    return { approvedAt: new Date(), approvedByUserId: actor.userID || null, approvedBy: AUTO_APPROVER, approvalReason: AUTO_REASON };
  }

  /** Any user. Enters a haulier invoice; an exact match not blocked and not held (autoApprovalHolds) is approved at once. */
  async create(actor: Actor, input: HaulierInvoiceInput): Promise<HaulierInvoice> {
    const companyId = actor.companyID;
    const haulierId = input.haulierCustomerId;
    const { name: haulierName, party: read } = await this.haulier(haulierId);
    const clean = cleanInvoiceInput(input);
    // The VAT register read now, as at an approval (Test Council S7-08): a haulier outside the nightly run - none of its
    // invoices open or unpaid - had its exact match held as "last checked more than 7 days ago". Out of reach, the stored check decides.
    await refreshHaulierVat([haulierId]);
    const profile = await this.profile(companyId, haulierId);
    // The stricter of today's VAT id and country and those a manager approved the haulier with (Test Council S7-03).
    const party = ruledParty(read, profile);
    const { resolved, known } = await this.resolveToSave(companyId, haulierId, clean);
    const papers = paperHolds({ hasCopy: !!(input.fileName && input.fileBase64), duzp: clean.duzp, vatPayer: vatPayer(party), grossCzk: await grossCzk(clean) });
    const { blockReasons, holdReasons, match, published } = this.assess(profile, clean, resolved, [actor.userID || null], party, [
      ...identityHolds(read, approvedIdentity(profile)),
      ...(await this.proofHolds(companyId, resolved)),
      ...papers,
      ...(await screeningHolds(haulierId, haulierName)),
    ]);
    const by = await userName(actor.userID);
    const approved = match.status === "APPROVED";
    const plans = approved
      ? await this.planReal(companyId, clean, resolved.map((r, n) => ({ id: String(n), targetKind: r.input.targetKind, targetId: r.input.targetId, invoiced: r.input.invoiced })), actor)
      : [];
    const file = await this.storeFile(companyId, input.fileName, input.fileBase64);

    const { saved, owed } = await this.keepingFile(file, () => this.guardUnique(() =>
      inTx(async (tx) => {
        await this.assertFree(tx, companyId, haulierId, clean, resolved, known);
        const { lines: _lines, ...header } = clean;
        const saved = await haulierInvoiceRepository.insert(
          tx,
          {
            companyId,
            haulierCustomerId: haulierId,
            haulierName,
            kind: "INVOICE",
            ...header,
            ...dueDates(clean, profile),
            ...identityValues(party),
            bankAccountPublished: published,
            status: match.status,
            blockReasons,
            holdReasons,
            difference: match.difference,
            ...this.autoApproval(match.status, actor),
            ...this.fileValues(file),
            createdByUserId: actor.userID || null,
            createdBy: by,
            enteredByUserIds: actor.userID ? [actor.userID] : [],
            version: 1,
          },
          this.lineValues(resolved),
        );
        await this.event(tx, companyId, actor, by, "haulier_invoice_entered", saved.invoice, `Haulier invoice ${saved.invoice.invoiceNumber} entered: ${statusText(saved.invoice, match.mismatches)}`);
        const owed = approved ? await this.writeReal(tx, companyId, plans, saved.lines) : [];
        if (approved) await this.event(tx, companyId, actor, by, "haulier_invoice_approved", saved.invoice, `Haulier invoice ${saved.invoice.invoiceNumber} approved automatically (exact match)`, AUTO_REASON);
        return { saved, owed };
      }),
    ));
    await this.deliver(owed);
    return this.shownOne(actor, await this.load(companyId, saved.invoice.id));
  }

  /** Any user. Saves the whole invoice again (DRAFT, NEEDS_APPROVAL or BLOCKED) with the version read; the status is worked out again. */
  async update(actor: Actor, id: string, input: HaulierInvoiceInput & { version: number }): Promise<HaulierInvoice> {
    const companyId = actor.companyID;
    const cur = await this.load(companyId, id);
    if (!Number.isInteger(input.version) || input.version < 1) throw bad("version must be the version you read");
    if (input.haulierCustomerId !== cur.invoice.haulierCustomerId) throw bad("The haulier of an invoice cannot be changed: reject it and enter a new one");
    if (!EDITABLE.includes(cur.invoice.status)) throw APIError.failedPrecondition(`An invoice that is ${cur.invoice.status.toLowerCase().replace("_", " ")} cannot be changed`);
    if (cur.invoice.version !== input.version) throw APIError.aborted(INVOICE_CONFLICT);
    if (cur.invoice.kind === "CREDIT_NOTE") return this.saveCredit(actor, await this.load(companyId, cur.invoice.creditsInvoiceId!), input, cur);
    const haulierId = cur.invoice.haulierCustomerId;
    const clean = cleanInvoiceInput(input);
    // "Check again": nothing a person typed is changed and no copy comes with it, so whoever pressed it entered nothing (Test Council S6-08).
    const unchanged = !(input.fileName && input.fileBase64) && sameAsSaved(clean, { ...cur.invoice, statedDueDate: cur.invoice.statedDueDate ?? null, receivedOn: cur.invoice.receivedOn ?? null }, cur.lines);
    // An invoice from before the day received was kept (trucking migration 0018), saved again without one: it stays without,
    // and its due date stays the printed one - never the day of this save plus the agreed days (Test Council S6-09 (a)).
    const noReceivedDay = !cur.invoice.receivedOn && !input.receivedOn;
    // An amount changed after the first save - now, or in an earlier save of this invoice - never approves itself: the page
    // has shown what we expect (Review 4, M2). The hold stays through "Check again" until a manager approves or rejects.
    const corrected = amountsChanged(clean, cur.invoice, cur.lines) || (cur.invoice.holdReasons ?? []).includes(AMOUNTS_CORRECTED);
    // The VAT register read now, as on entry and at an approval (Test Council S7-08).
    await refreshHaulierVat([haulierId]);
    const profile = await this.profile(companyId, haulierId);
    const { resolved, known } = await this.resolveToSave(companyId, haulierId, clean);
    const read = await this.vatParty(haulierId);
    const party = ruledParty(read, profile);
    const papers = paperHolds({
      hasCopy: !!(input.fileName && input.fileBase64) || !!cur.invoice.fileStorageKey,
      duzp: clean.duzp,
      vatPayer: vatPayer(party),
      grossCzk: await grossCzk(clean),
    });
    const { blockReasons, holdReasons, match, published } = this.assess(
      profile,
      clean,
      resolved,
      [unchanged ? null : actor.userID || null, cur.invoice.createdByUserId, ...cur.invoice.enteredByUserIds],
      party,
      [
        ...identityHolds(read, approvedIdentity(profile)),
        ...(await this.proofHolds(companyId, resolved)),
        ...papers,
        ...(await screeningHolds(haulierId, cur.invoice.haulierName)),
        ...(corrected ? [AMOUNTS_CORRECTED] : []),
      ],
    );
    const by = await userName(actor.userID);
    const approved = match.status === "APPROVED";
    const plans = approved
      ? await this.planReal(companyId, clean, resolved.map((r, n) => ({ id: String(n), targetKind: r.input.targetKind, targetId: r.input.targetId, invoiced: r.input.invoiced })), actor)
      : [];
    const file = await this.storeFile(companyId, input.fileName, input.fileBase64);

    const owed = await this.keepingFile(file, () => this.guardUnique(() =>
      inTx(async (tx) => {
        await this.assertFree(tx, companyId, haulierId, clean, resolved, known, cur.invoice.id);
        const { lines: _lines, ...header } = clean;
        const row = await haulierInvoiceRepository.update(tx, companyId, cur.invoice.id, input.version, EDITABLE, {
          ...header,
          ...(noReceivedDay ? { dueDate: clean.dueDate ?? cur.invoice.dueDate, statedDueDate: clean.dueDate ?? cur.invoice.statedDueDate ?? null, receivedOn: null } : dueDates(clean, profile)),
          ...identityValues(party),
          bankAccountPublished: published,
          status: match.status,
          blockReasons,
          holdReasons,
          difference: match.difference,
          ...this.autoApproval(match.status, actor),
          ...this.fileValues(file),
          // Whoever changes it is one of those who entered it (the version read keeps two saves apart); a save that
          // changes nothing - "Check again" - is no entry (Test Council S6-08).
          enteredByUserIds: unchanged ? savers(cur.invoice) : savers(cur.invoice, actor.userID),
        });
        if (!row) throw APIError.aborted(INVOICE_CONFLICT);
        const lines = await haulierInvoiceRepository.replaceLines(tx, companyId, row.id, this.lineValues(resolved));
        await this.event(tx, companyId, actor, by, "haulier_invoice_updated", row, `Haulier invoice ${row.invoiceNumber} changed: ${statusText(row, match.mismatches)}`);
        if (!approved) return [];
        const owed = await this.writeReal(tx, companyId, plans, lines);
        await this.event(tx, companyId, actor, by, "haulier_invoice_approved", row, `Haulier invoice ${row.invoiceNumber} approved automatically (exact match)`, AUTO_REASON);
        return owed;
      }),
    ));
    await this.deliver(owed);
    return this.shownOne(actor, await this.load(companyId, cur.invoice.id));
  }

  /**
   * Manager only, with a reason. Approves payment of an invoice with a difference. Refused - for
   * everyone - while the haulier fails the VAT bank-account check (worked out again now).
   */
  async approve(actor: Actor, id: string, reason: unknown, differenceInput?: DifferenceInput | null, seenHoldReasons?: unknown): Promise<HaulierInvoice> {
    requireManager(actor.role, APPROVE_WHAT);
    const why = cleanReason(reason, "approval");
    const companyId = actor.companyID;
    const cur = await this.load(companyId, id);
    if (cur.invoice.status === "APPROVED") throw APIError.failedPrecondition("The invoice is already approved");
    // An invoice with no lines is always a draft: its own reason first, or "draft cannot be approved" hides it (TRC-2140).
    if (!cur.lines.length) throw APIError.failedPrecondition("The invoice has no lines");
    if (!APPROVABLE.includes(cur.invoice.status)) throw APIError.failedPrecondition(`An invoice that is ${cur.invoice.status.toLowerCase().replace("_", " ")} cannot be approved`);
    if (cur.invoice.kind === "CREDIT_NOTE") return this.approveCredit(actor, cur, why);
    // The VAT register read now (Owl Council 3, D14 (b)); out of reach, the check of the last 7 days still counts.
    const registerRead = await refreshHaulierVat([cur.invoice.haulierCustomerId]);
    // A line above its expected cost: who carries it is decided now (Owl Council 3, F8).
    const above = linesAbove(cur.lines);
    const haulierId = cur.invoice.haulierCustomerId;
    // No payment without the invoice's copy and - from a VAT payer - its DUZP (Owl Council 3, F7).
    // The VAT id and country: the stricter of today's and those a manager approved the haulier with (Test Council S7-03).
    const read = await this.vatParty(haulierId);
    const approvedAs = approvedIdentity(await this.profile(companyId, haulierId));
    const party = stricterIdentity(read, approvedAs);
    const papers = approvalPapersRefusal({ hasCopy: !!cur.invoice.fileStorageKey, duzp: cur.invoice.duzp, vatPayer: vatPayer(party) });
    if (papers) throw APIError.failedPrecondition(papers);
    // Nothing is paid to a haulier the sanctions screening found, or that cannot be read now (Owl Council 3, C7).
    const [screened] = await screeningHolds(haulierId, cur.invoice.haulierName);
    if (screened) throw APIError.failedPrecondition(screened);
    const by = await userName(actor.userID);
    // The real cost is planned before the transaction: the plan asks Shipments for the jobs'
    // departments, and the haulier's lock is not held while another service answers. What it is
    // planned on here - each line's target, its price and the jobs sharing it - is read again under
    // the lock below, so a change in between is refused rather than sent as a stale real cost.
    const targets = await this.realTargets(companyId, cur.lines);
    const plans = await this.planReal(companyId, cur.invoice, cur.lines, actor, targets);
    // A recharge goes to the one customer job of each line above; a line shared by several jobs or billed internally cannot be.
    const aboveJobs = above.map((x) => {
      const t = targets[cur.lines.indexOf(x.line)] ?? null;
      const jobs = t?.jobs ?? [];
      return { ...x, jobs, job: jobs.length === 1 ? jobs[0]! : null, shared: jobs.length !== 1, internal: jobs.some((j) => j.internal) };
    });
    const aboveRefs = new Map((await consignmentRepository.findMany(companyId, aboveJobs.flatMap((x) => x.jobs.map((j) => j.consignmentId)))).map((c) => [c.id, c.ref]));
    // The jobs' claims files (Shipments) and the ČNB rate of a converted line are read here, just before the lock, and
    // handed to the check under it: no other service is asked while the haulier's invoice lock is held (Trucking's one
    // lock order, services/lockOrder.ts). The trips, their prices and the POD are still read under the lock; a claim
    // decided in the moment between is caught as any claim decided after an approval is - "credit owed".
    const lineInputs = cur.lines.map((l) => ({ targetKind: l.targetKind, targetId: l.targetId, invoiced: l.invoiced, note: l.note }));
    const claimsRead = await haulierClaims.claimsFor(companyId, lineInputs.map((l) => ({ kind: l.targetKind, id: l.targetId })));
    const rateRead = cur.lines.some((l) => l.rate) ? await this.czkRate(rateDayOf(cur.invoice)) : null;
    let profile: HaulierProfile | null = null;
    const owed = await inTx(async (tx) => {
      await haulierInvoiceRepository.lockHaulier(tx, companyId, haulierId);
      // Worked out again under the haulier's lock: a claim decided, a price changed or the VAT
      // profile fixed (or broken) since the save counts - the payment is approved on today's figures.
      profile = await this.profile(companyId, haulierId);
      const blockReasons = invoiceBlockReasons(profile, cur.invoice.bankAccount, party);
      if (blockReasons.length) {
        // The register's rules are a Czech VAT payer's; an account not on file blocks anyone's (Test Council S7-01).
        throw APIError.failedPrecondition(`Payment cannot be approved${czechVatPayer(party) ? " (Czech VAT joint liability)" : ""}: ${blockReasons.join("; ")}`).withDetails({ blockReasons });
      }
      // The VAT register checked on or after the DUZP and within 7 days (Owl Council 3, D14 (a)).
      const vatCheck = vatCheckRefusal(profile?.vatCheckedAt ?? null, cur.invoice.duzp, businessDay(new Date()), party);
      if (vatCheck) throw APIError.failedPrecondition(registerRead ? vatCheck : `${vatCheck} (${NOT_REACHED})`);
      // Four eyes: who entered the invoice, or last changed the haulier's bank accounts, can't approve its payment.
      if (actor.userID && (savers(cur.invoice).includes(actor.userID) || actor.userID === profile?.bankAccountsChangedByUserId)) {
        throw APIError.permissionDenied(FOUR_EYES);
      }
      // The trips and deliveries as they are under the lock, read in this transaction: a price, charge or extra changed since
      // the save takes this lock first, so it is seen here and refused (FIGURES_CHANGED, TARGETS_CHANGED), never approved stale.
      const now = await this.resolve(companyId, haulierId, cur.invoice.currency, lineInputs, rateDayOf(cur.invoice), { claims: claimsRead, rate: rateRead }, tx);
      // Nor who gave up a claim on its trips in the job's claims file: the full price they made due is another manager's to release (S7-02).
      const gaveUp = claimGivenUpRefusal(actor.userID, now.map((r) => ({ ref: r.ref, givenUp: r.claimsGivenUp, givenUpBy: r.claimsGivenUpBy })));
      if (gaveUp) throw APIError.permissionDenied(gaveUp);
      // Nor who raised a price of it after the order went out (Owl Council 4, K20).
      const raised = priceRaisedRefusal(actor.userID, now);
      if (raised) throw APIError.permissionDenied(raised);
      if (figuresChanged(cur.lines, now)) throw APIError.failedPrecondition(FIGURES_CHANGED);
      // Held while a claim on its trips is open in the job's claims file (D15): answered there first.
      const claimsOpen = claimHolds(now.map((r) => ({ ref: r.ref, open: r.openClaims, currency: r.price?.currency ?? r.currency })));
      if (claimsOpen.length) throw APIError.failedPrecondition(claimsOpen.join("; "));
      // The POD and the delivery exceptions read again now (Test Council S6-01; Review 3 R3A-1). The POD holds kept with the
      // approval are those of THIS moment - the ones saved on the day the invoice was typed are replaced, not added to - so
      // "Do not pay yet" later compares with what the manager really approved: a POD that was missing on Monday, came in on
      // Tuesday and is voided after the approval is said. And the manager must have been shown today's POD holds: an
      // approval sent from a page opened before a POD was voided is refused, to be looked at again. A VAT id or country
      // changed since the save is kept too (S7-03).
      const savedHolds = cur.invoice.holdReasons ?? [];
      const proofs = proofsOfLines(await this.proofsOf(companyId, cur.lines.map((l) => ({ kind: l.targetKind, id: l.targetId }))), cur.lines);
      const holdsNow = withPodHoldsNow(savedHolds, proofs);
      // A caller that does not say what it showed is taken to have shown the saved holds.
      const seen = Array.isArray(seenHoldReasons) ? seenHoldReasons.filter((h): h is string => typeof h === "string") : savedHolds;
      if (!samePodHolds(seen, holdsNow)) throw APIError.aborted(POD_CHANGED);
      const identitySince = identityHolds(read, approvedAs).filter((h) => !savedHolds.includes(h));
      const openNow = [...holdsNow.filter(isPodHold), ...identitySince];
      // The jobs' departments came from Shipments before the lock and are not read again (another
      // service's data is never locked here); the targets are ours, and must still be as planned.
      if (!sameRealTargets(targets, await this.realTargets(companyId, cur.lines, tx))) throw APIError.aborted(TARGETS_CHANGED);
      // Asked last, once nothing else stops the approval: who carries what is above the expected cost (F8).
      const difference = cleanDifference(differenceInput, above.reduce((n, x) => n + x.above, 0));
      if (difference?.action === "RECHARGE") {
        const cannot = aboveJobs.find((x) => !x.job || x.internal);
        if (cannot) {
          throw APIError.failedPrecondition(
            `${cannot.line.targetRef} ${cannot.shared ? "is shared by several jobs" : "is billed internally"}: its difference cannot be recharged to a customer — claim it back or absorb it`,
          );
        }
      }
      const row = await haulierInvoiceRepository.update(tx, companyId, cur.invoice.id, cur.invoice.version, APPROVABLE, {
        status: "APPROVED",
        blockReasons: [],
        holdReasons: [...holdsNow, ...identitySince],
        ...identityValues(party),
        bankAccountPublished: bankAccountCheck(profile, cur.invoice.bankAccount).published,
        approvedAt: new Date(),
        approvedByUserId: actor.userID || null,
        approvedBy: by,
        approvalReason: why,
        differenceDecision: difference
          ? { ...difference, amount: Math.round(above.reduce((n, x) => n + x.above, 0) * 100) / 100, currency: row0Currency(cur.invoice.currency), by, at: new Date().toISOString() }
          : null,
      });
      if (!row) throw APIError.aborted(INVOICE_CONFLICT);
      const owed = await this.writeReal(tx, companyId, plans, cur.lines);
      // Recharged: a selling line on each customer job; claimed: a notice asks for the haulier's credit note (F8).
      const extra: TruckingOutboxInput[] = [];
      // Consignments are written in id order (services/lockOrder.ts): the lines by their lowest consignment, the jobs of a line by id.
      const firstJob = (x: (typeof aboveJobs)[number]) => x.jobs.map((j) => j.consignmentId).sort()[0] ?? "";
      for (const x of [...aboveJobs].sort((a, b) => firstJob(a).localeCompare(firstJob(b)))) {
        const money = `${x.above.toFixed(2)} ${row.currency}`;
        if (difference?.action === "RECHARGE" && x.job) {
          const ref = aboveRefs.get(x.job.consignmentId) ?? x.line.targetRef;
          extra.push(owedTo(actor, x.job, "costs", rechargeCosts(x.line.id, ref, x.line.targetRef, row.invoiceNumber, x.above, row.currency, difference.chargeCode!)));
        }
        // A claim is noted on every job the line's cost is shared by (one credit note is asked for).
        for (const job of difference?.action === "CLAIM" ? [...x.jobs].sort((a, b) => a.consignmentId.localeCompare(b.consignmentId)) : []) {
          const added = await consignmentRepository.addNotice(tx, companyId, job.consignmentId, {
            key: `difference:${x.line.id}`,
            code: "HAULIER_CREDIT",
            text: `Credit from haulier: ${money} above the expected cost on invoice ${row.invoiceNumber} (${x.line.targetRef}) is claimed back — once the haulier accepts, enter its credit note`,
            at: new Date().toISOString(),
          });
          if (added) {
            await appendEvent(tx, companyId, {
              kind: "haulier_credit_needed",
              consignmentId: job.consignmentId,
              byUserId: actor.userID || null,
              byName: by,
              payload: { changes: {}, summary: `${money} above the expected cost on haulier invoice ${row.invoiceNumber} claimed back from the haulier`, facts: { invoiceId: row.id, lineId: x.line.id } },
            });
          }
        }
      }
      if (extra.length) await truckingOutboxRepository.enqueue(tx, companyId, extra);
      const said = difference ? `; what is above the expected cost is ${DIFFERENCE_ACTION_LABEL[difference.action]}${difference.chargeCode ? ` (${difference.chargeCode})` : ""}` : "";
      const although = openNow.length ? `; open at the approval: ${openNow.join("; ")}` : "";
      await this.event(tx, companyId, actor, by, "haulier_invoice_approved", row, `Haulier invoice ${row.invoiceNumber} approved with a difference of ${row.difference.toFixed(2)} ${row.currency}${said}${although}`, why, "approved", difference ? { differenceAction: difference.action } : {});
      return [...new Set([...owed, ...extra.map((o) => o.consignmentId)])];
    });
    await this.deliver(owed);
    return this.shownOne(actor, await this.load(companyId, cur.invoice.id));
  }

  /**
   * Manager only. Notes that an approved invoice was paid, on `paidOn` (a day not after today nor before the
   * invoice's issue day; today when not given) - by hand (Council Outlay 7, step 6b, E7); a payment read back from the
   * bank is paidFromBank.
   */
  async markPaid(actor: Actor, id: string, paidOn: unknown, reason?: unknown): Promise<HaulierInvoice> {
    requireManager(actor.role, "note a haulier invoice as paid");
    const companyId = actor.companyID;
    const today = businessDay(new Date());
    const day = paidOn === undefined || paidOn === null || paidOn === "" ? today : paidOnDay(paidOn);
    if (day > today) throw APIError.invalidArgument("The day it was paid cannot be after today");
    const cur = await this.load(companyId, id);
    await this.assertPayable(companyId, cur, day);
    const credit = cur.invoice.kind === "CREDIT_NOTE";
    // The VAT register read on the day paid (Owl Council 3, D14 (b)); out of reach, the manual rule decides.
    const registerRead = credit ? true : await refreshHaulierVat([cur.invoice.haulierCustomerId]);
    const reasons = await this.payReasonsOn(companyId, cur, day);
    const why = reasons.length && typeof reason === "string" && reason.trim() ? cleanReason(reason, "payment") : null;
    if (reasons.length && !why) {
      throw APIError.failedPrecondition(`Before noting the payment: ${reasons.join("; ")}${registerRead ? "" : ` (${NOT_REACHED})`}. If it was paid already, note it with the reason`).withDetails({ payReasons: reasons });
    }
    const by = await userName(actor.userID);
    await inTx((tx) => this.notePaid(tx, actor, by, cur, day, reasons, why, null));
    return this.get(actor, id);
  }

  /** What stands against noting this document as paid at all on `day`, also with a reason. */
  private async assertPayable(companyId: string, cur: StoredInvoice, day: string): Promise<void> {
    if (cur.invoice.status !== "APPROVED") throw APIError.failedPrecondition("Only an approved invoice can be paid");
    if (cur.invoice.paidOn) throw APIError.failedPrecondition(`The invoice was already noted as paid on ${cur.invoice.paidOn}`);
    // A haulier blocked for fraud is paid nothing, also with a reason: another manager lifts the block first (Owl Council 4, K23).
    if (cur.invoice.kind === "INVOICE" && (await this.profile(companyId, cur.invoice.haulierCustomerId))?.blockKind === "FRAUD") throw APIError.failedPrecondition(FRAUD_HOLDS);
    if (day < cur.invoice.issueDate) throw APIError.invalidArgument(`The day it was paid cannot be before the invoice was issued (${cur.invoice.issueDate})`);
  }

  /**
   * Why the invoice may not be paid on `day`, which a manager's reason overrules. Checked again on the day paid (Owl
   * Council 3, D14 (a), H1): the haulier's VAT status and account as they are now, and a VAT register check of the last
   * 7 days. A payment made already despite them is noted with the manager's reason, which the history keeps. And its
   * claims (D15): one open in the job's claims file, or a credit owed back for one accepted since the approval. A credit
   * note is settled (the haulier paid it back, or it was taken off a payment): nothing is paid to it.
   */
  private async payReasonsOn(companyId: string, cur: StoredInvoice, day: string): Promise<string[]> {
    if (cur.invoice.kind === "CREDIT_NOTE") return [];
    const extras = await this.readExtras(companyId, [cur]);
    const claims = lineClaimStates(cur.lines, extras.claims, givenBack(extras.credited), cur.invoice.differenceDecision, waitingBack(extras.credited));
    return [
      ...(await this.payStops(companyId, cur, day)),
      ...claimPayReasons(claims),
      ...podPayReasons(proofsOfLines(extras.proofs, cur.lines), cur.invoice.holdReasons ?? []),
      // One approved before the copy and the DUZP were asked for (Test Council S6-09 (b)).
      ...paperPayReasons({ hasCopy: !!cur.invoice.fileStorageKey, duzp: cur.invoice.duzp, vatPayer: vatPayer(identityOf(cur.invoice)) }),
    ];
  }

  /** Writes the payment and its line in the history; `bank`: the statement entry it was read back from (null = by hand). */
  private async notePaid(tx: Tx, actor: Actor, by: string, cur: StoredInvoice, day: string, reasons: string[], why: string | null, bank: Pick<BankPaymentEntry, "id" | "text"> | null): Promise<void> {
    const companyId = actor.companyID;
    const row = await haulierInvoiceRepository.update(tx, companyId, cur.invoice.id, cur.invoice.version, ["APPROVED"], {
      paidOn: day,
      paidAt: new Date(),
      paidByUserId: actor.userID || null,
      paidBy: by,
      paidBankEntryId: bank?.id ?? null,
      paidBankText: bank?.text ?? null,
    });
    if (!row) throw APIError.aborted(INVOICE_CONFLICT);
    const money = `${row.totalGross.toFixed(2)} ${row.currency}`;
    const from = bank ? ` (${bank.text})` : "";
    const although = why ? ` - although: ${reasons.join("; ")}` : "";
    await this.event(
      tx,
      companyId,
      actor,
      by,
      "haulier_invoice_paid",
      row,
      row.kind === "CREDIT_NOTE" ? `Credit note ${row.invoiceNumber} settled on ${day}: ${money} given back${from}${although}` : `Haulier invoice ${row.invoiceNumber} paid on ${day}: ${money}${from}${although}`,
      why ?? undefined,
    );
  }

  // ---- payments read back from the bank (Owl Council 4, step 8) -----------------------------------

  /**
   * Manager only. The documents a bank statement's money out may have paid, for Invoicing to match (its
   * lib/haulierBankMatch): approved and not paid, still open, noted as paid on or after `handSince` (by hand, or from a
   * bank entry not asked about), and those the entries paid. Nothing is decided here.
   */
  async bankDocuments(actor: Actor, entryIds: string[], handSince: string): Promise<{ documents: BankPayableDocument[]; cut: boolean }> {
    requireManager(actor.role, "read the payments of a bank statement");
    const ids = [...new Set(entryIds)].filter((x) => isUuid(x));
    const asked = new Set(ids);
    const rows = await haulierInvoiceRepository.forBank(actor.companyID, ids, paidOnDay(handSince), MAX_BANK_DOCUMENTS + 1);
    const documents = rows.map((r) => bankPayable(r, asked));
    // The paid ones the entries did not pay are read up to the same limit as those to pay.
    const paidLately = documents.filter((d) => d.state === "by_hand" || d.state === "from_bank").length;
    return { documents, cut: documents.filter((d) => !d.paidOn).length > MAX_BANK_DOCUMENTS || paidLately > MAX_BANK_DOCUMENTS };
  }

  /**
   * Manager only. The documents noted as paid from a bank entry that a statement's payments name again by their symbol,
   * whenever they were paid (re-review of system-29), for Invoicing to match after `bankDocuments`: each `from_bank`.
   * The names are bounded by the entries (Invoicing's namesIn); anything not shaped as one is left out.
   */
  async bankNamedDocuments(actor: Actor, names: BankDocumentNames): Promise<{ documents: BankPayableDocument[]; cut: boolean }> {
    requireManager(actor.role, "read the payments of a bank statement");
    const rows = await haulierInvoiceRepository.paidFromBankNamed(actor.companyID, bankNames(names), MAX_BANK_DOCUMENTS + 1);
    return { documents: rows.slice(0, MAX_BANK_DOCUMENTS).map((r) => bankPayable(r, NO_ENTRIES)), cut: rows.length > MAX_BANK_DOCUMENTS };
  }

  /**
   * Manager only. Notes one bank entry (money out, read from a statement) as the payment of these approved documents -
   * all or nothing, on the day the bank booked it; credit notes are what was taken off the payment. The checks are
   * Mark paid's, and two of its own: what the documents come to is the amount the bank paid, and the money went to the
   * account on the invoice. Any of them asks for a reason (`reasons`, nothing noted). An entry is noted once: the same
   * documents again are answered as done, others are refused until its payments are taken back.
   */
  async paidFromBank(actor: Actor, entry: BankPaymentEntry, items: { id: string; version: number }[], reason?: unknown): Promise<{ noted: boolean; reasons: string[] }> {
    requireManager(actor.role, "note a haulier invoice as paid");
    const companyId = actor.companyID;
    if (!isUuid(entry.id) || !(entry.amount > 0)) throw bad("Unknown bank entry");
    const day = paidOnDay(entry.day);
    if (day > businessDay(new Date())) throw bad("The day it was paid cannot be after today");
    const ids = [...new Set(items.map((x) => x.id))].sort();
    if (!ids.length) throw bad("Choose at least one haulier invoice this payment pays");
    if (ids.length !== items.length) throw bad("An invoice is chosen twice");
    if (ids.length > MAX_BANK_ITEMS) throw bad(`At most ${MAX_BANK_ITEMS} invoices in one payment`);
    const docs: StoredInvoice[] = [];
    for (const id of ids) docs.push(await this.load(companyId, id));
    const alreadyAll = (paid: { id: string }[]) => paid.length === ids.length && paid.every((p) => ids.includes(p.id));
    if (docs.every((d) => d.invoice.paidBankEntryId === entry.id)) return { noted: true, reasons: [] };
    // One entry pays one payee: another haulier's credit note would be settled by a payment it never saw, and two
    // hauliers' invoices from an entry that names no account would pass every check. Refused, also with a reason.
    const hauliers = new Set(docs.map((d) => d.invoice.haulierCustomerId));
    if (hauliers.size > 1) {
      const names = [...new Set(docs.map((d) => d.invoice.haulierName || d.invoice.invoiceNumber))].join(", ");
      throw APIError.failedPrecondition(`One payment pays one haulier: the documents chosen are of ${hauliers.size} (${names})`);
    }

    for (const d of docs) {
      if (d.invoice.currency !== entry.currency) throw APIError.failedPrecondition(`${d.invoice.invoiceNumber} is in ${d.invoice.currency}, the payment in ${entry.currency}: note it on the invoice by hand`);
      await this.assertPayable(companyId, d, day).catch((err: unknown) => {
        throw err instanceof APIError ? new APIError(err.code, `${d.invoice.invoiceNumber}: ${err.message}`) : err;
      });
      if (d.invoice.version !== items.find((x) => x.id === d.invoice.id)!.version) throw APIError.aborted(`${d.invoice.invoiceNumber}: ${INVOICE_CONFLICT}`);
    }
    const total = round2(docs.reduce((sum, d) => sum + (d.invoice.kind === "CREDIT_NOTE" ? -d.invoice.totalGross : d.invoice.totalGross), 0));
    if (total <= 0) throw APIError.failedPrecondition("The credit notes chosen are not less than the invoices: nothing would have been paid");
    const invoices = docs.filter((d) => d.invoice.kind === "INVOICE");
    const registerRead = await refreshHaulierVat(invoices.map((d) => d.invoice.haulierCustomerId));
    // About the payment as a whole (first), then about each document: its line in the history names only its own.
    const whole = bankSumReason(total, entry.amount, entry.currency);
    const own = new Map<string, string[]>();
    // The register out of reach is said only beside what Mark paid checks: it has nothing to do with an amount.
    let checked = false;
    for (const d of docs) {
      const account = d.invoice.kind === "INVOICE" ? bankAccountReason(entry.account, d.invoice.bankAccount) : null;
      const stops = await this.payReasonsOn(companyId, d, day);
      checked ||= stops.length > 0;
      own.set(d.invoice.id, [...(account ? [account] : []), ...stops]);
    }
    const reasons = [...(whole ? [whole] : []), ...docs.flatMap((d) => own.get(d.invoice.id)!.map((r) => `${d.invoice.invoiceNumber}: ${r}`))];
    const why = reasons.length && typeof reason === "string" && reason.trim() ? cleanReason(reason, "payment") : null;
    if (reasons.length && !why) return { noted: false, reasons: registerRead || !checked ? reasons : [...reasons, NOT_REACHED] };

    const by = await userName(actor.userID);
    await inTx(async (tx) => {
      const paid = await haulierInvoiceRepository.lockBankEntry(tx, companyId, entry.id);
      if (paid.length) {
        // A double click: the first one noted exactly these.
        if (alreadyAll(paid)) return;
        throw APIError.failedPrecondition(`This payment is noted on ${paid.map((p) => p.invoiceNumber).join(", ")} already: take that payment back on the invoice first`);
      }
      for (const d of docs) {
        const mine = [...(whole ? [whole] : []), ...own.get(d.invoice.id)!];
        await this.notePaid(tx, actor, by, d, day, mine, mine.length ? why : null, entry);
      }
    });
    return { noted: true, reasons: [] };
  }

  /**
   * Why the haulier itself may not be paid on `day`: its VAT status and account as they are now, and its sanctions
   * screening - a match, a possible match, or one that cannot be read now, as at the approval (Test Council S10-02: a hit
   * found after the approval used to stop nothing). The VAT id and country: the stricter of those the invoice was
   * approved with, those a manager approved the haulier with and today's (S7-03); a Customer Database that does not
   * answer leaves the first two to decide.
   */
  private async payStops(companyId: string, cur: StoredInvoice, day: string): Promise<string[]> {
    const haulierId = cur.invoice.haulierCustomerId;
    const profile = await this.profile(companyId, haulierId);
    const today = await this.vatParty(haulierId).catch(() => null);
    // One approved before its VAT id and country were kept: those a manager approved the haulier with, else today's (Test Council S7-23).
    const saved = identityOf(cur.invoice);
    const base = saved ? stricterIdentity(saved, approvedIdentity(profile)) : (approvedIdentity(profile) ?? today);
    const party = stricterIdentity(base, today);
    return [...paymentReasons(profile, cur.invoice.bankAccount, party, day), ...(await screeningHolds(haulierId, cur.invoice.haulierName))];
  }

  /** Manager only, with a reason: takes back a payment noted by mistake. */
  async markUnpaid(actor: Actor, id: string, reason: unknown): Promise<HaulierInvoice> {
    requireManager(actor.role, "take back a haulier invoice's payment");
    const why = cleanReason(reason, "taking the payment back");
    const companyId = actor.companyID;
    const cur = await this.load(companyId, id);
    if (!cur.invoice.paidOn) throw APIError.failedPrecondition("The invoice is not noted as paid");
    const by = await userName(actor.userID);
    await inTx(async (tx) => {
      const row = await haulierInvoiceRepository.update(tx, companyId, cur.invoice.id, cur.invoice.version, ["APPROVED"], { paidOn: null, paidAt: null, paidByUserId: null, paidBy: null, paidBankEntryId: null, paidBankText: null });
      if (!row) throw APIError.aborted(INVOICE_CONFLICT);
      await this.event(tx, companyId, actor, by, "haulier_invoice_unpaid", row, `${docWord(row)} ${row.invoiceNumber}: the ${row.kind === "CREDIT_NOTE" ? "settlement" : "payment"} of ${cur.invoice.paidOn} taken back`, why);
    });
    return this.get(actor, id);
  }

  /**
   * Manager only, with a reason (Review 3 R3A-3). Marks an approved invoice or credit note "Entered in Pohoda by hand" -
   * one the export leaves out (its figures do not add up, no ČNB rate) is booked there by hand, and without the mark it
   * stayed in every month-end accrual and was pulled into every later export. `entered` false takes the mark back.
   * No export carries a marked document; the mark, who and why are kept on it and in the history.
   */
  async pohodaByHand(actor: Actor, id: string, entered: boolean, reason: unknown): Promise<HaulierInvoice> {
    requireManager(actor.role, "mark a haulier invoice as entered in Pohoda by hand");
    const why = cleanReason(reason, entered ? "mark" : "taking the mark back");
    const companyId = actor.companyID;
    const cur = await this.load(companyId, id);
    const inv = cur.invoice;
    if (inv.status !== "APPROVED") throw APIError.failedPrecondition("Only an approved document is entered in Pohoda");
    if (entered && inv.pohodaExportedAt) {
      throw APIError.failedPrecondition(inv.pohodaByHandBy ? "It is already marked as entered in Pohoda by hand" : "It went to Pohoda in an export already");
    }
    if (!entered && !(inv.pohodaExportedAt && inv.pohodaByHandBy)) throw APIError.failedPrecondition("It is not marked as entered in Pohoda by hand");
    const by = await userName(actor.userID);
    await inTx(async (tx) => {
      // The mark is set only while no export filed the document (an export marks it without a new version, so the
      // version read alone would let the mark write over an export of the same moment), and taken back only while it is the mark.
      const row = await haulierInvoiceRepository.setPohodaByHand(tx, companyId, inv.id, inv.version, entered ? { by, reason: why } : null);
      if (!row) throw APIError.aborted(POHODA_MARK_CONFLICT);
      await this.event(tx, companyId, actor, by, "haulier_invoice_updated", row, `${docWord(row)} ${row.invoiceNumber} ${entered ? "marked as entered in Pohoda by hand" : "no longer marked as entered in Pohoda by hand"}`, why, undefined, { pohodaByHand: entered });
    });
    return this.get(actor, id);
  }

  /** Manager only, with a reason. The invoice is not paid; its trips and deliveries may go on another invoice. */
  async reject(actor: Actor, id: string, reason: unknown): Promise<HaulierInvoice> {
    requireManager(actor.role, "reject a haulier invoice");
    const why = cleanReason(reason, "rejection");
    const companyId = actor.companyID;
    const cur = await this.load(companyId, id);
    if (cur.invoice.status === "REJECTED") throw APIError.failedPrecondition("The invoice is already rejected");
    if (!EDITABLE.includes(cur.invoice.status)) throw APIError.failedPrecondition("An approved invoice cannot be rejected");
    const by = await userName(actor.userID);
    await inTx(async (tx) => {
      const row = await haulierInvoiceRepository.update(tx, companyId, cur.invoice.id, cur.invoice.version, EDITABLE, {
        status: "REJECTED",
        rejectedAt: new Date(),
        rejectedByUserId: actor.userID || null,
        rejectedBy: by,
        rejectReason: why,
      });
      if (!row) throw APIError.aborted(INVOICE_CONFLICT);
      await haulierInvoiceRepository.releaseLines(tx, companyId, row.id);
      await this.event(tx, companyId, actor, by, "haulier_invoice_rejected", row, `${docWord(row)} ${row.invoiceNumber} rejected`, why, "rejected");
    });
    return this.shownOne(actor, await this.load(companyId, cur.invoice.id));
  }

  // ---- credit notes (Owl Council 3, F4 · H4 · F7) ------------------------------------------------

  /**
   * Any user. Enters the haulier's credit note to one of its approved invoices, typed from its paper: each trip or delivery
   * of that invoice it gives back on, never more than its line still holds. What is expected back is the credit owed for the
   * claims accepted since the invoice was approved: an exact match with its copy (and, from a VAT payer, its DUZP and 21 %
   * VAT) is approved at once and lowers the real cost of those trips; anything else - a price put right, say - waits for a
   * manager. Nothing is paid on it, so the VAT register never blocks it.
   */
  async createCreditNote(actor: Actor, invoiceId: string, input: HaulierCreditNoteInput): Promise<HaulierInvoice> {
    return this.saveCredit(actor, await this.load(actor.companyID, invoiceId), input);
  }

  /** A credit note's lines checked against its invoice: each one of that invoice's trips or deliveries, giving back no more than its line still holds. */
  private async resolveCredit(companyId: string, original: StoredInvoice, lines: HaulierInvoiceLineInput[], exceptId?: string): Promise<ResolvedCredit[]> {
    const lineOf = new Map(original.lines.map((l) => [targetKey(l.targetKind, l.targetId), l]));
    const targets = lines.map((l) => ({ kind: l.targetKind, id: l.targetId }));
    const [claims, credits] = await Promise.all([haulierClaims.claimsFor(companyId, targets), haulierInvoiceRepository.creditsFor(companyId, targets, exceptId)]);
    return lines.map((input, i) => {
      const n = i + 1;
      const key = targetKey(input.targetKind, input.targetId);
      const line = lineOf.get(key);
      if (!line) throw bad(`Line ${n}: this trip or delivery is not on invoice ${original.invoice.invoiceNumber}`);
      const other = credits.get(key) ?? { approved: 0, open: 0 };
      const { expected } = creditLine(
        {
          ref: line.targetRef,
          invoiced: line.invoiced,
          claimed: line.claimed,
          // A claim is in the price's currency: the invoice's converted line takes it at its rate. What was above the
          // expected cost and "claimed back from the haulier" is owed back with it (Test Council S11-Q1 (b)): the credit
          // note for exactly that matches, and approves itself.
          acceptedNow: round2((claims.get(input.targetId)?.accepted ?? 0) * (line.rate ?? 1) + claimedBackOnLine(line, original.invoice.differenceDecision)),
          otherCredits: round2(other.approved + other.open),
          credited: input.invoiced,
        },
        n,
      );
      return { input, line, ref: line.targetRef, expected, approvedOther: other.approved };
    });
  }

  /** Under the haulier's lock: no other credit note took the room meanwhile, and the approved ones are still those the real cost was planned on. */
  private async assertCreditRoom(tx: Tx, companyId: string, resolved: ResolvedCredit[], exceptId?: string): Promise<void> {
    const credits = await haulierInvoiceRepository.creditsFor(
      companyId,
      resolved.map((r) => ({ kind: r.input.targetKind, id: r.input.targetId })),
      exceptId,
      tx,
    );
    for (const r of resolved) {
      const other = credits.get(targetKey(r.input.targetKind, r.input.targetId)) ?? { approved: 0, open: 0 };
      if (round2(other.approved) !== round2(r.approvedOther) || round2(r.input.invoiced) > round2(r.line.invoiced - other.approved - other.open)) {
        throw APIError.aborted(`Another credit note of ${r.ref} was saved meanwhile. Reload and try again.`);
      }
    }
  }

  /**
   * The real cost once the credit note is approved: each trip or delivery it gives back on carries its invoice line less every
   * approved credit note, this one too - pushed again to the Road jobs' rows under the invoice's number "less" the credit
   * notes'. The credit note's lines keep where their part went (allocations, below 0). Planned before the transaction: the
   * jobs' departments come from Shipments.
   */
  private async planCredit(companyId: string, original: StoredInvoice, resolved: ResolvedCredit[], creditNumber: string, actor: Actor) {
    const targets = await this.realTargets(companyId, resolved.map((r) => r.line));
    const approvedBefore = (await haulierInvoiceRepository.creditNotesOf(companyId, [original.invoice.id]))
      .filter((n) => n.status === "APPROVED" && n.invoiceNumber !== creditNumber)
      .map((n) => n.invoiceNumber);
    const label = creditedLabel(original.invoice.invoiceNumber, [...approvedBefore, creditNumber]);
    const lineOf = (r: ResolvedCredit, n: number, invoiced: number) => ({ id: String(n), targetKind: r.line.targetKind, targetId: r.line.targetId, invoiced });
    const [real, credit] = await Promise.all([
      this.planReal(
        companyId,
        { currency: original.invoice.currency, invoiceNumber: label },
        resolved.map((r, n) => lineOf(r, n, round2(r.line.invoiced - r.approvedOther - r.input.invoiced))),
        actor,
        targets,
      ),
      this.planReal(companyId, { currency: original.invoice.currency, invoiceNumber: creditNumber }, resolved.map((r, n) => lineOf(r, n, -r.input.invoiced)), actor, targets),
    ]);
    return { owed: real.flatMap((p) => p.owed), allocations: credit.map((p) => p.allocations) };
  }

  /** Writes an approved credit note's real cost in its transaction; answers the consignments owed a delivery. */
  private async writeCredit(tx: Tx, companyId: string, plan: Awaited<ReturnType<HaulierInvoiceService["planCredit"]>>, lines: TruckingHaulierInvoiceLineRecord[]): Promise<string[]> {
    for (const [n, line] of lines.entries()) await haulierInvoiceRepository.setAllocations(tx, companyId, line.id, plan.allocations[n] ?? []);
    await truckingOutboxRepository.enqueue(tx, companyId, plan.owed);
    return [...new Set(plan.owed.map((o) => o.consignmentId))];
  }

  private creditLineValues(resolved: ResolvedCredit[], currency: "CZK" | "EUR"): LineValues[] {
    return resolved.map((r) => ({
      targetKind: r.input.targetKind,
      targetId: r.input.targetId,
      targetRef: r.ref,
      expected: r.expected,
      claimed: 0,
      invoiced: r.input.invoiced,
      currency,
      note: r.input.note,
      live: true,
      allocations: [],
      credit: true,
    }));
  }

  /** Enters a credit note (`cur` absent) or saves it again; its status worked out as an invoice's, without the VAT register. */
  private async saveCredit(actor: Actor, original: StoredInvoice, input: HaulierCreditNoteInput, cur?: StoredInvoice): Promise<HaulierInvoice> {
    const companyId = actor.companyID;
    const o = original.invoice;
    if (o.kind !== "INVOICE") throw APIError.failedPrecondition("A credit note is entered against an invoice, never against another credit note");
    if (o.status !== "APPROVED") {
      throw APIError.failedPrecondition("A credit note is entered against an approved invoice: an open one is saved again with the right amounts, or rejected");
    }
    const haulierId = o.haulierCustomerId;
    const clean = cleanInvoiceInput({ ...input, dueDate: null, currency: o.currency, bankAccount: o.bankAccount });
    if (!clean.lines.length) throw bad("Name what the credit note gives back: at least one trip or delivery of the invoice");
    const party = await this.vatParty(haulierId);
    const resolved = await this.resolveCredit(companyId, original, clean.lines, cur?.invoice.id);
    const hasCopy = !!(input.fileName && input.fileBase64) || !!cur?.invoice.fileStorageKey;
    // Saved again, as an invoice is (update): "Check again" - nothing typed changed and no copy comes with it - makes whoever
    // pressed it no saver, so a manager may still approve it (Test Council S6-08); an amount changed after the first save -
    // now or in an earlier save - never approves itself (Review 4, M2).
    const unchanged = !!cur && !(input.fileName && input.fileBase64) && sameAsSaved(clean, { ...cur.invoice, statedDueDate: cur.invoice.statedDueDate ?? null, receivedOn: cur.invoice.receivedOn ?? null }, cur.lines);
    const corrected = !!cur && (amountsChanged(clean, cur.invoice, cur.lines) || (cur.invoice.holdReasons ?? []).includes(AMOUNTS_CORRECTED));
    // Its paper as an invoice's (a copy; a VAT payer's DUZP and 21 % VAT); nothing of a payment's checks: nothing is paid on it.
    const holdReasons = [
      ...paperHolds({ hasCopy, duzp: clean.duzp, vatPayer: vatPayer(party), grossCzk: 0 }),
      ...vatRegimeHolds(party, clean.vatAmount, clean.totalNet, clean.currency),
      ...(corrected ? [AMOUNTS_CORRECTED] : []),
    ];
    const match = matchInvoice(clean.totalNet, resolved.map((r) => ({ expected: r.expected, invoiced: r.input.invoiced })), [], holdReasons);
    const approved = match.status === "APPROVED";
    const plan = approved ? await this.planCredit(companyId, original, resolved, clean.invoiceNumber, actor) : null;
    const by = await userName(actor.userID);
    const file = await this.storeFile(companyId, input.fileName, input.fileBase64);
    const { lines: _lines, dueDate: _printed, ...header } = clean;
    const values = {
      ...header,
      dueDate: null,
      statedDueDate: null,
      ...identityValues(party),
      bankAccountPublished: null,
      status: match.status,
      blockReasons: [],
      holdReasons,
      difference: match.difference,
      ...this.autoApproval(match.status, actor),
      ...this.fileValues(file),
    };
    const { id, owed } = await this.keepingFile(file, () =>
      this.guardUnique(() =>
        inTx(async (tx) => {
          await haulierInvoiceRepository.lockHaulier(tx, companyId, haulierId);
          await this.assertCreditRoom(tx, companyId, resolved, cur?.invoice.id);
          const dup = await haulierInvoiceRepository.findByNumber(tx, companyId, haulierId, clean.invoiceNumberKey, cur?.invoice.id);
          if (dup) throw APIError.alreadyExists(`${dup.kind === "CREDIT_NOTE" ? "Credit note" : "Invoice"} ${dup.invoiceNumber} of this haulier is already entered`);
          let row: TruckingHaulierInvoiceRecord;
          let lines: TruckingHaulierInvoiceLineRecord[];
          if (cur) {
            const updated = await haulierInvoiceRepository.update(tx, companyId, cur.invoice.id, cur.invoice.version, EDITABLE, {
              ...values,
              enteredByUserIds: unchanged ? savers(cur.invoice) : savers(cur.invoice, actor.userID),
            });
            if (!updated) throw APIError.aborted(INVOICE_CONFLICT);
            row = updated;
            lines = await haulierInvoiceRepository.replaceLines(tx, companyId, row.id, this.creditLineValues(resolved, o.currency));
            await this.event(tx, companyId, actor, by, "haulier_invoice_updated", row, `Credit note ${row.invoiceNumber} to invoice ${o.invoiceNumber} changed: ${statusText(row, match.mismatches)}`);
          } else {
            const saved = await haulierInvoiceRepository.insert(
              tx,
              {
                companyId,
                haulierCustomerId: haulierId,
                haulierName: o.haulierName,
                kind: "CREDIT_NOTE",
                creditsInvoiceId: o.id,
                creditsInvoiceNumber: o.invoiceNumber,
                ...values,
                createdByUserId: actor.userID || null,
                createdBy: by,
                enteredByUserIds: actor.userID ? [actor.userID] : [],
                version: 1,
              },
              this.creditLineValues(resolved, o.currency),
            );
            row = saved.invoice;
            lines = saved.lines;
            await this.event(tx, companyId, actor, by, "haulier_invoice_entered", row, `Credit note ${row.invoiceNumber} to invoice ${o.invoiceNumber} entered: ${statusText(row, match.mismatches)}`);
          }
          if (!approved || !plan) return { id: row.id, owed: [] as string[] };
          const owed = await this.writeCredit(tx, companyId, plan, lines);
          await this.event(tx, companyId, actor, by, "haulier_invoice_approved", row, `Credit note ${row.invoiceNumber} approved automatically (exact match): the real cost of its trips lowered`, AUTO_REASON);
          return { id: row.id, owed };
        }),
      ),
    );
    await this.deliver(owed);
    return this.shownOne(actor, await this.load(companyId, id));
  }

  /** Manager only, with a reason (approve()). Four eyes: who entered it does not approve it; then the real cost is lowered. */
  private async approveCredit(actor: Actor, cur: StoredInvoice, why: string): Promise<HaulierInvoice> {
    const companyId = actor.companyID;
    const original = await this.load(companyId, cur.invoice.creditsInvoiceId!);
    const haulierId = cur.invoice.haulierCustomerId;
    const party = await this.vatParty(haulierId);
    const papers = approvalPapersRefusal({ hasCopy: !!cur.invoice.fileStorageKey, duzp: cur.invoice.duzp, vatPayer: vatPayer(party) });
    if (papers) throw APIError.failedPrecondition(papers);
    if (actor.userID && savers(cur.invoice).includes(actor.userID)) throw APIError.permissionDenied(FOUR_EYES);
    const resolved = await this.resolveCredit(
      companyId,
      original,
      cur.lines.map((l) => ({ targetKind: l.targetKind, targetId: l.targetId, invoiced: l.invoiced, note: l.note })),
      cur.invoice.id,
    );
    if (figuresChanged(cur.lines, resolved.map((r) => ({ input: r.input, expected: r.expected, claimed: 0 })))) throw APIError.failedPrecondition(FIGURES_CHANGED);
    const plan = await this.planCredit(companyId, original, resolved, cur.invoice.invoiceNumber, actor);
    const by = await userName(actor.userID);
    const owed = await inTx(async (tx) => {
      await haulierInvoiceRepository.lockHaulier(tx, companyId, haulierId);
      await this.assertCreditRoom(tx, companyId, resolved, cur.invoice.id);
      const row = await haulierInvoiceRepository.update(tx, companyId, cur.invoice.id, cur.invoice.version, APPROVABLE, {
        status: "APPROVED",
        blockReasons: [],
        approvedAt: new Date(),
        approvedByUserId: actor.userID || null,
        approvedBy: by,
        approvalReason: why,
      });
      if (!row) throw APIError.aborted(INVOICE_CONFLICT);
      const owed = await this.writeCredit(tx, companyId, plan, cur.lines);
      await this.event(tx, companyId, actor, by, "haulier_invoice_approved", row, `Credit note ${row.invoiceNumber} approved: the real cost of its trips lowered`, why, "approved");
      return owed;
    });
    await this.deliver(owed);
    return this.shownOne(actor, await this.load(companyId, cur.invoice.id));
  }

  // A unique index refused the write (a save at the same moment got there first).
  private async guardUnique<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      if (isUniqueViolation(err)) throw APIError.alreadyExists("This invoice number or one of its trips is already on another invoice of the haulier");
      throw err;
    }
  }

  // ---- reading ----------------------------------------------------------------------------------

  async get(actor: Actor, id: string): Promise<HaulierInvoice> {
    return this.shownOne(actor, await this.load(actor.companyID, id));
  }

  /**
   * The newest invoices (at most 1000) of the status or view, and haulier; with how many there are in all and
   * every status and view counted over all of them (the open ones read to work their status out), so
   * a cut list is said and never counted from.
   */
  async list(
    actor: Actor,
    filter: { status?: HaulierInvoiceStatus; view?: HaulierInvoiceView; haulierCustomerId?: string },
  ): Promise<{ invoices: HaulierInvoice[]; listed: number; total: number; truncated: boolean; counts: HaulierInvoiceCounts; views: HaulierInvoiceViewCounts }> {
    const view = filter.view || undefined;
    if (view && !INVOICE_VIEWS.includes(view)) throw bad("Unknown view");
    if (view && filter.status) throw bad("Ask for a status or a view, not both");
    if (view === "creditOwed") {
      // Worked out from the claims, over the invoices the Money tab reads: its figure and this list are the same ones.
      const whole = await this.list(actor, { haulierCustomerId: filter.haulierCustomerId });
      const read = await this.forMoney(actor.companyID, new Date(Date.now() - SETTLED_DAYS * 86_400_000));
      if (!read.claimsRead) throw APIError.unavailable("The claims could not be read just now: try again in a moment");
      const owing = read.invoices.filter((i) => i.creditOwed.length && (!filter.haulierCustomerId || i.haulierCustomerId === filter.haulierCustomerId));
      return { ...whole, invoices: owing, listed: owing.length, total: owing.length, truncated: read.cut };
    }
    // Every view is of approved invoices.
    const status = view ? "APPROVED" : filter.status || undefined;
    if (status && !INVOICE_STATUSES.includes(status)) throw bad("Unknown status");
    const haulierCustomerId = filter.haulierCustomerId || undefined;
    if (haulierCustomerId && !isUuid(haulierCustomerId)) throw bad("Unknown haulier");
    const companyId = actor.companyID;
    // An open invoice's status is worked out on reading: it is filtered by that, not the stored one.
    const statuses = !status ? undefined : OPEN_STATUSES.includes(status) ? OPEN_STATUSES : [status];
    const today = businessDay(new Date());
    const [stored, byStored, openRead, since, views] = await Promise.all([
      haulierInvoiceRepository.list(companyId, { statuses, haulierCustomerId, view, today }),
      haulierInvoiceRepository.statusCounts(companyId, haulierCustomerId),
      statuses === OPEN_STATUSES ? Promise.resolve(null) : haulierInvoiceRepository.list(companyId, { statuses: OPEN_STATUSES, haulierCustomerId }),
      haulierInvoiceRepository.paymentTrackingSince(),
      haulierInvoiceRepository.viewCounts(companyId, today, haulierCustomerId),
    ]);
    const open = openRead ?? stored;
    const [profiles, extras] = await Promise.all([
      haulierRepository.findMany(companyId, [...new Set([...stored, ...open].map((s) => s.invoice.haulierCustomerId))]),
      this.readExtras(companyId, stored),
    ]);
    const profileOf = new Map(profiles.map((p) => [p.profile.customerId, toProfile(p)]));
    const shown = (s: StoredInvoice) => toInvoice(s, profileOf.get(s.invoice.haulierCustomerId) ?? null, since, extras, actor);
    const invoices = stored.map(shown);
    const counts: HaulierInvoiceCounts = { DRAFT: 0, MATCHED: 0, NEEDS_APPROVAL: 0, APPROVED: 0, BLOCKED: 0, REJECTED: 0 };
    for (const r of byStored) if (!OPEN_STATUSES.includes(r.status)) counts[r.status] += r.n;
    for (const i of open.map(shown)) counts[i.status] += 1;
    // What the list's own read matches in all: more than it read is a cut list.
    const matching = view ? views[view] : byStored.reduce((n, r) => n + (!statuses || statuses.includes(r.status) ? r.n : 0), 0);
    return {
      invoices: status ? invoices.filter((i) => i.status === status) : invoices,
      listed: stored.length,
      total: status && !view ? counts[status] : matching,
      truncated: matching > stored.length,
      counts,
      views,
    };
  }

  /**
   * The invoices and credit notes that need a manager's approval now, each with why a given manager may not give it
   * (Council Outlay 16, step 4): the list's own status and refusal, asked of anybody and not only of the reader.
   * `cut`: there are more open ones than are read at once, so the newest entered are not among them.
   */
  async waitingForApproval(actor: Actor): Promise<{ waiting: HaulierInvoiceWaiting[]; claimsRead: boolean; cut: boolean }> {
    const companyId = actor.companyID;
    // The longest entered first: past the limit it is the newest that are left out, and the answer says so (`cut`).
    const read = await haulierInvoiceRepository.oldestOpen(companyId, OPEN_STATUSES, MAX_WAITING + 1);
    const stored = read.slice(0, MAX_WAITING);
    const [profiles, extras, since] = await Promise.all([
      haulierRepository.findMany(companyId, [...new Set(stored.map((s) => s.invoice.haulierCustomerId))]),
      this.readExtras(companyId, stored),
      haulierInvoiceRepository.paymentTrackingSince(),
    ]);
    const profileOf = new Map(profiles.map((p) => [p.profile.customerId, toProfile(p)]));
    const asked = stored.flatMap((s) => {
      const profile = profileOf.get(s.invoice.haulierCustomerId) ?? null;
      const invoice = toInvoice(s, profile, since, extras, actor);
      return invoice.status === "NEEDS_APPROVAL" ? [{ s, profile, invoice }] : [];
    });
    const screenings = await screeningsOf(asked.map((a) => a.s.invoice.haulierCustomerId));
    const waiting = asked.map(({ s, profile, invoice }): HaulierInvoiceWaiting => {
      const { haulierVatId: dic, haulierCountry: country, haulierCustomerId } = s.invoice;
      // The VAT id as saved with the invoice: approve() reads today's.
      const party = stricterIdentity({ dic, country }, approvedIdentity(profile));
      const papers = approvalPapersRefusal({ hasCopy: !!s.invoice.fileStorageKey, duzp: s.invoice.duzp, vatPayer: vatPayer(party) });
      // A credit note gives money back: approveCredit asks for its papers only.
      const stopped =
        s.invoice.kind === "CREDIT_NOTE"
          ? null
          : (screeningStop(screenings.get(haulierCustomerId), s.invoice.haulierName || "The haulier") ??
            claimHolds(s.lines.map((l) => ({ ref: l.targetRef, open: extras.claims?.get(l.targetId)?.open ?? 0, currency: s.invoice.currency })))[0]);
      return {
        invoice,
        first: papers ?? stopped ?? null,
        refusalFor: (p) => approveRefusalOf({ userID: p.userId, role: p.role as Actor["role"] }, s, profile, extras),
      };
    });
    return { waiting, claimsRead: extras.claims !== null, cut: read.length > MAX_WAITING };
  }

  /**
   * A haulier's approved invoices not noted as paid, for the Customer Database's What we owe (Council Review 5,
   * C-1): every one of them up to 10,000 (the soonest due first), without lines, each saying whether its
   * payment is noted here.
   */
  async unpaidOf(companyId: string, haulierCustomerId: string): Promise<{ invoices: UnpaidHaulierInvoice[]; truncated: boolean }> {
    if (typeof haulierCustomerId !== "string" || !isUuid(haulierCustomerId)) throw bad("Unknown haulier");
    const [rows, since] = await Promise.all([
      haulierInvoiceRepository.unpaidApproved(companyId, haulierCustomerId, MAX_UNPAID + 1),
      haulierInvoiceRepository.paymentTrackingSince(),
    ]);
    const invoices = rows.slice(0, MAX_UNPAID).map((r) => ({
      id: r.id,
      invoiceNumber: r.invoiceNumber,
      issueDate: r.issueDate,
      dueDate: r.dueDate,
      // A credit note not settled is owed the other way: below 0, so a total of what we owe nets it.
      totalGross: r.kind === "CREDIT_NOTE" ? round2(-r.totalGross) : r.totalGross,
      currency: r.currency,
      paymentTracked: paymentTracked({ paidOn: null, approvedAt: r.approvedAt }, since),
      creditNote: r.kind === "CREDIT_NOTE",
      creditsInvoiceId: r.creditsInvoiceId,
    }));
    return { invoices, truncated: rows.length > MAX_UNPAID };
  }

  /** Stored invoices as Trucking shows them: an open one's status and block reasons worked out against its haulier's profile now. */
  private async shownAll(companyId: string, stored: StoredInvoice[]): Promise<HaulierInvoice[]> {
    if (!stored.length) return [];
    const [profiles, since, extras] = await Promise.all([
      haulierRepository.findMany(companyId, [...new Set(stored.map((s) => s.invoice.haulierCustomerId))]),
      haulierInvoiceRepository.paymentTrackingSince(),
      this.readExtras(companyId, stored),
    ]);
    const profileOf = new Map(profiles.map((p) => [p.profile.customerId, toProfile(p)]));
    return stored.map((s) => toInvoice(s, profileOf.get(s.invoice.haulierCustomerId) ?? null, since, extras));
  }

  /**
   * The invoices of Trucking → Managers → Money (Council Outlay 16, step 5), as shown now: everything not settled, and
   * the settled ones approved since `since`. `claimsRead` false: what the hauliers owe back is not known.
   */
  async forMoney(companyId: string, since: Date): Promise<{ invoices: HaulierInvoice[]; claimsRead: boolean; cut: boolean }> {
    const stored = await haulierInvoiceRepository.forMoney(companyId, since, MAX_MONEY + 1);
    const read = stored.slice(0, MAX_MONEY);
    const [profiles, trackedSince, extras] = await Promise.all([
      haulierRepository.findMany(companyId, [...new Set(read.map((s) => s.invoice.haulierCustomerId))]),
      haulierInvoiceRepository.paymentTrackingSince(),
      this.readExtras(companyId, read),
    ]);
    const profileOf = new Map(profiles.map((p) => [p.profile.customerId, toProfile(p)]));
    return {
      invoices: read.map((s) => toInvoice(s, profileOf.get(s.invoice.haulierCustomerId) ?? null, trackedSince, extras)),
      claimsRead: extras.claims !== null,
      cut: stored.length > MAX_MONEY,
    };
  }

  /**
   * The haulier invoices not settled of each of these jobs, each job's once: where they stand and when they are due.
   * What their claims, credit notes and PODs say is not read: none of it moves a status or a due date.
   */
  async unsettledOfJobs(companyId: string, shipmentIds: string[]): Promise<Map<string, HaulierInvoice[]>> {
    const targets = await haulierInvoiceRepository.targetsOfJobs(companyId, shipmentIds);
    const stored = await haulierInvoiceRepository.unsettledOfTargets(companyId, [...new Set(targets.map((t) => t.targetId))]);
    const [profiles, trackedSince] = await Promise.all([
      haulierRepository.findMany(companyId, [...new Set(stored.map((s) => s.invoice.haulierCustomerId))]),
      haulierInvoiceRepository.paymentTrackingSince(),
    ]);
    const profileOf = new Map(profiles.map((p) => [p.profile.customerId, toProfile(p)]));
    const jobsOf = new Map<string, string[]>();
    for (const t of targets) jobsOf.set(t.targetId, [...(jobsOf.get(t.targetId) ?? []), t.shipmentId]);
    const out = new Map<string, HaulierInvoice[]>();
    for (const s of stored) {
      const shown = toInvoice(s, profileOf.get(s.invoice.haulierCustomerId) ?? null, trackedSince);
      for (const job of new Set(s.lines.flatMap((l) => jobsOf.get(l.targetId) ?? []))) out.set(job, [...(out.get(job) ?? []), shown]);
    }
    return out;
  }

  /**
   * The company's live invoices for Finance → Accounts Payable (read only), newest issued first: a page of them,
   * how many match in all, and whether that is more than handed. Filtered by the status Trucking shows, so an
   * open invoice is matched on its status worked out now, never the stored one. No statuses = every invoice.
   */
  async factsOf(
    companyId: string,
    req: { statuses?: unknown; limit?: unknown; offset?: unknown },
  ): Promise<{ invoices: HaulierInvoiceFact[]; total: number; truncated: boolean }> {
    if (req.statuses !== undefined && req.statuses !== null && !Array.isArray(req.statuses)) throw bad("Unknown status");
    const asked = (req.statuses ?? []) as unknown[];
    if (asked.some((s) => !INVOICE_STATUSES.includes(s as HaulierInvoiceStatus))) throw bad("Unknown status");
    const wanted = asked.length ? [...new Set(asked as HaulierInvoiceStatus[])] : null;
    const limit = wholeIn(req.limit, 1, MAX_FACTS, MAX_FACTS, "limit");
    const offset = wholeIn(req.offset, 0, Number.MAX_SAFE_INTEGER, 0, "offset");

    // An open invoice stays open when its status is worked out again (DRAFT, NEEDS_APPROVAL or BLOCKED among
    // themselves), so the stored status filters exactly unless only some open statuses are asked for: then the
    // open invoices are worked out first and the ones now in an asked status are matched by id.
    let filter: { statuses?: HaulierInvoiceStatus[]; ids?: string[] } = wanted ? { statuses: wanted } : {};
    let openCut = false;
    const openWanted = (wanted ?? []).filter((s) => OPEN_STATUSES.includes(s));
    if (openWanted.length && openWanted.length < OPEN_STATUSES.length) {
      const open = await haulierInvoiceRepository.page(companyId, { statuses: OPEN_STATUSES }, MAX_OPEN_READ, 0);
      openCut = open.total > open.stored.length;
      const ids = (await this.shownAll(companyId, open.stored)).filter((inv) => openWanted.includes(inv.status)).map((inv) => inv.id);
      filter = { statuses: wanted!.filter((s) => !OPEN_STATUSES.includes(s)), ids };
    }
    const { stored, total } = await haulierInvoiceRepository.page(companyId, filter, limit, offset);
    // Worked out again for the page: one whose haulier changed between the two reads is left out, never mis-labelled.
    const invoices = (await this.shownAll(companyId, stored)).filter((inv) => !wanted || wanted.includes(inv.status)).map(toFact);
    return { invoices, total, truncated: openCut || offset + stored.length < total };
  }

  /**
   * The haulier's done trips and partner deliveries not yet on an approved invoice (those on an
   * invoice still open are marked alreadyInvoiced), oldest first; expected = cost − claims.
   */
  async candidates(actor: Actor, haulierCustomerId: string): Promise<HaulierInvoiceCandidate[]> {
    const companyId = actor.companyID;
    if (typeof haulierCustomerId !== "string" || !isUuid(haulierCustomerId)) throw bad("Choose a haulier");
    const [trips, legs] = await Promise.all([
      haulierInvoiceRepository.doneTrips(companyId, haulierCustomerId),
      haulierInvoiceRepository.donePartnerLegs(companyId, haulierCustomerId),
    ]);
    const all: (Omit<HaulierInvoiceCandidate, "claimed" | "claimOpen" | "expected" | "alreadyInvoiced"> & { cost: number })[] = [
      ...trips.flatMap((t) => {
        // A cancelled trip with a cancellation charge is invoiced for the charge (R7 · H6).
        const price = chargedPrice(t);
        return price ? [{ kind: "TRIP" as const, id: t.id, ref: t.cancelledAt ? `${t.ref} (cancelled)` : t.ref, date: t.plannedPickupDate, cost: price.total, currency: price.currency }] : [];
      }),
      ...legs.map(({ leg, consignment: c }) => ({
        kind: "PARTNER_LEG" as const,
        id: leg.id,
        ref: `${c.ref} partner delivery`,
        date: c.deliveredAt ? businessDay(c.deliveredAt) : c.pickupDate,
        cost: leg.buy!.total,
        currency: leg.buy!.currency,
      })),
    ];
    if (!all.length) return [];
    const targets = all.map((x) => ({ kind: x.kind, id: x.id }));
    const [uses, claims] = await Promise.all([haulierInvoiceRepository.targetUses(companyId, targets), haulierClaims.claimsFor(companyId, targets)]);
    const approved = new Set(uses.filter((u) => u.status === "APPROVED").map((u) => targetKey(u.targetKind, u.targetId)));
    const open = new Set(uses.filter((u) => u.status !== "APPROVED").map((u) => targetKey(u.targetKind, u.targetId)));
    return all
      .filter((x) => !approved.has(targetKey(x.kind, x.id)))
      .map(({ cost, ...x }) => {
        const claimed = round2(claims.get(x.id)?.accepted ?? 0);
        return { ...x, expected: round2(cost - claimed), claimed, claimOpen: round2(claims.get(x.id)?.open ?? 0), alreadyInvoiced: open.has(targetKey(x.kind, x.id)) };
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
  }

  /** The uploaded copy of the invoice. */
  async file(actor: Actor, id: string): Promise<FileDownload> {
    const { invoice } = await this.load(actor.companyID, id);
    if (!invoice.fileStorageKey || !invoice.fileName) throw APIError.notFound("No file was uploaded with this invoice");
    const bytes = await truckingDocumentBucket.download(invoice.fileStorageKey);
    return { fileName: invoice.fileName, fileBase64: bytes.toString("base64"), contentType: servedFileType(invoice.fileContentType ?? "") };
  }
}

/**
 * The status in words for the history. `mismatches`: the match's (matchInvoice) - a total that matches
 * while the lines do not is said so, never "difference 0.00".
 */
export function statusText(r: Pick<TruckingHaulierInvoiceRecord, "status" | "difference" | "currency" | "blockReasons" | "holdReasons">, mismatches: string[] = []): string {
  const also = r.holdReasons?.length ? ` (also: ${r.holdReasons.join("; ")})` : "";
  switch (r.status) {
    case "APPROVED":
      return "exact match";
    case "BLOCKED":
      return `blocked - ${r.blockReasons.join("; ")}`;
    case "NEEDS_APPROVAL":
      if (r.difference === 0 && mismatches.length) return `the total matches but the lines do not: ${mismatches.join("; ")} - needs a manager's approval${also}`;
      if (r.difference === 0 && r.holdReasons?.length) return `exact match held for a manager's approval - ${r.holdReasons.join("; ")}`;
      return `difference ${r.difference.toFixed(2)} ${r.currency}, needs a manager's approval${also}`;
    default:
      return r.status.toLowerCase();
  }
}

export const haulierInvoiceService = new HaulierInvoiceService();
