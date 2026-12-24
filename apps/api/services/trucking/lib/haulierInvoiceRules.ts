import { APIError } from "encore.dev/api";
import { addDays, businessDay, isRealYmd } from "../../../lib/businessDate";
import { isUuid } from "../../../lib/uuid";
import { accountListed, normaliseBankAccount } from "./bankAccount";
import { splitCents } from "./costSplit";
import { formatDay } from "./format";
import { BANK_HOLD_DAYS, bankConfirmationNote, bankHoldUntil } from "./haulierRules";
import type { HaulierProfile } from "../interfaces/interfaces";
import type { HaulierInvoiceInput, HaulierInvoiceLineInput, HaulierInvoiceStatus } from "../interfaces/haulierInvoice.interfaces";

// Haulier invoice rules (owner decisions, Phase 6): EXACT match only - any difference from what we
// expect to pay needs a manager's approval with a reason; and payment is never approved while
// the haulier is an unreliable VAT payer, its account is not published in the VAT register, the
// invoice's account is not one of its accounts on file (any haulier, a Czech VAT payer or not: Test
// Council S7-01), or the haulier is blocked (Czech VAT joint liability, ručení za DPH; a redirected
// invoice) - a hard block nobody can override. Pure.

export const MAX_INVOICE_LINES = 200;
export const MAX_REASON = 500;

const bad = (message: string) => APIError.invalidArgument(message);

/** Amount → whole cents. */
export const cents = (n: number): number => Math.round(n * 100);
const fromCents = (c: number): number => c / 100;

/**
 * When each line of one save is written: a millisecond apart, in the order entered. The lines are read back by their
 * time, and lines written at one database moment would come back in the random order of their ids (TC-1241).
 */
export const enteredOrderTimes = (count: number, at: Date = new Date()): Date[] => Array.from({ length: count }, (_, n) => new Date(at.getTime() + n));

/** The invoice number as compared for duplicates: capitals, no spaces. */
export const invoiceNumberKey = (n: string): string => n.replace(/\s+/g, "").toUpperCase();

/** The profile parts the VAT check reads (null = the haulier has no trucking profile). */
export type VatProfile = Pick<HaulierProfile, "vatUnreliable" | "bankAccountPublished" | "bankAccounts" | "blocked" | "blockReason" | "vatCheckedAt"> & Partial<Pick<HaulierProfile, "blockKind">>;

/** The haulier's VAT id and country as an invoice keeps them (both "" when not known). */
export interface VatIdentity {
  dic: string;
  country: string;
}

/**
 * Whether the Czech VAT register's rules apply to the haulier (Owl Council 3, F2 · H1 · C6): a Czech
 * VAT payer - a VAT id, and Czech. One whose VAT id is not known is taken as one (as before).
 */
export function czechVatPayer(party: VatIdentity | null): boolean {
  if (!party || (!party.dic.trim() && !party.country.trim())) return true;
  if (!party.dic.trim()) return false;
  return vatCountry(party) === "CZ";
}

/**
 * The country a haulier with a VAT id pays its VAT in (Test Council S7-11): the VAT id's own prefix first - a
 * company from abroad registered for Czech VAT (CZ…) is in the Czech register and we are liable for its VAT like
 * any Czech payer's - and the seat's country only for a VAT id without a prefix; CZ when neither says.
 */
export function vatCountry(party: VatIdentity): string {
  const dic = party.dic.trim().toUpperCase();
  const prefix = /^[A-Z]{2}/.test(dic) ? dic.slice(0, 2) : "";
  return (prefix || party.country.trim().toUpperCase() || "CZ").slice(0, 2);
}

const shownIdentity = (p: VatIdentity) => {
  const dic = p.dic.trim().toUpperCase();
  return { dic, country: (p.country.trim().toUpperCase() || dic.slice(0, 2) || "CZ").slice(0, 2) };
};

/** Whether two readings of a haulier's VAT id and country say the same (spaces and capitals aside; no country = the VAT id's, else CZ). */
export function sameIdentity(a: VatIdentity, b: VatIdentity): boolean {
  const x = shownIdentity(a);
  const y = shownIdentity(b);
  return x.dic === y.dic && x.country === y.country;
}

/**
 * The stricter of two readings of the haulier's VAT id and country (Test Council S7-03): the one the
 * VAT register's rules apply to. `now`: as the Customer Database has them today (null = not known, the
 * strict reading already); `approved`: as a manager approved the haulier with (null = none kept).
 * So clearing a VAT id or moving the seat abroad in the Customer Database never switches the rules off.
 */
export function stricterIdentity(now: VatIdentity | null, approved: VatIdentity | null | undefined): VatIdentity | null {
  if (!now || !approved) return now;
  return czechVatPayer(approved) && !czechVatPayer(now) ? approved : now;
}

/**
 * A hold while the haulier's VAT id or country in the Customer Database is not what a manager approved
 * the haulier with (Test Council S7-03): the invoice never approves itself on a changed identity. A
 * manager approves the haulier again on its page once the change is real.
 */
export function identityHolds(now: VatIdentity | null, approved: VatIdentity | null | undefined): string[] {
  if (!now || !approved || sameIdentity(now, approved)) return [];
  const text = (p: VatIdentity) => {
    const s = shownIdentity(p);
    return `${s.dic || "no VAT id"}, ${s.country}`;
  };
  return [
    `The haulier's VAT id or country in the Customer Database (${text(now)}) is not what a manager approved the haulier with (${text(approved)}): a manager must approve the payment, and approves the haulier again if the change is right`,
  ];
}

/** A Czech account: normalised (a Czech IBAN too), it reads "prefix-number/bank"; any other IBAN is an account abroad. */
export const isCzechAccount = (account: string): boolean => /\/\d{4}$/.test(normaliseBankAccount(account) ?? account);

/** The invoice names an account we do not have for the haulier (Test Council S7-01): not paid until a manager has put it on the haulier's list. */
export const accountNotOnFile = (bankAccount: string) =>
  `Bank account ${bankAccount} is not one of the haulier's bank accounts on file: confirm it with the haulier on a phone number we already have, then a manager adds it on the haulier's Finance tab in the Customer Database`;

/**
 * Why payment of an invoice to this haulier into `bankAccount` may not be approved; empty = it may.
 * For EVERY haulier the invoice's account must be one of the haulier's accounts on file (Test Council
 * S7-01): an account only the invoice names is how a redirected invoice gets paid, and a foreign haulier
 * or one that is no VAT payer is no safer from that than a Czech VAT payer. The register's own tests -
 * the account published, and Czech - hold for a Czech VAT payer only: nobody else is in the register
 * (Owl Council 3, F2 · H1 · C6). `party`: the haulier's VAT id and country, null when not known (the
 * register's tests then apply).
 */
export function invoiceBlockReasons(p: VatProfile | null, bankAccount: string, party: VatIdentity | null = null): string[] {
  if (!p) return ["The haulier has no trucking profile: its VAT register check is not on file"];
  const out: string[] = [];
  if (p.vatUnreliable) out.push("The haulier is listed as an unreliable VAT payer (nespolehlivý plátce DPH): paying it would make us liable for its VAT");
  const onFile = accountListed(bankAccount, p.bankAccounts ?? []);
  if (czechVatPayer(party)) {
    if (!isCzechAccount(bankAccount)) {
      out.push(`Bank account ${bankAccount} is not a Czech account: paying a Czech VAT payer into an account abroad makes us liable for its VAT`);
    } else {
      if (!p.bankAccountPublished) out.push("The haulier's bank account is not marked as published in the VAT register");
      if (!onFile) out.push(`Bank account ${bankAccount} is not one of the haulier's accounts published in the VAT register`);
    }
  } else if (!onFile) {
    out.push(accountNotOnFile(bankAccount));
  }
  // A block for its quality or its papers keeps it off new work only: what it has done is paid (Owl Council 4, K23).
  if (holdsPayments(p)) out.push(p.blockReason ? `The haulier is blocked: ${p.blockReason}` : "The haulier is blocked");
  return out;
}

/** Whether a block holds the haulier's payments too: one for fraud, and one from before the kinds, which held them (Owl Council 4, K23). */
export const holdsPayments = (p: Partial<Pick<HaulierProfile, "blocked" | "blockKind">>): boolean => !!p.blocked && (p.blockKind === "FRAUD" || !p.blockKind);

/** How long a VAT register check covers an approval or a payment (Owl Council 3, D14 (a), until the look-up is built). */
export const VAT_CHECK_FRESH_DAYS = 7;

/**
 * Why the haulier's VAT register check does not cover approving the payment `today` (D14 (a)): never
 * checked, checked before the invoice's DUZP, or more than 7 days ago. None for a haulier not in the
 * Czech register.
 */
export function vatCheckRefusal(vatCheckedAt: string | null, duzp: string | null, today: string, party: VatIdentity | null): string | null {
  if (!czechVatPayer(party)) return null;
  const again = "check the VAT register again and note it on the haulier's VAT card";
  if (!vatCheckedAt) return `The VAT register has never been checked for this haulier: ${again}`;
  if (duzp && vatCheckedAt < duzp) return `The VAT register was last checked on ${formatDay(vatCheckedAt)}, before the invoice's DUZP ${formatDay(duzp)}: ${again}`;
  if (vatCheckedAt < addDays(today, -VAT_CHECK_FRESH_DAYS)) {
    return `The VAT register was last checked on ${formatDay(vatCheckedAt)}, more than ${VAT_CHECK_FRESH_DAYS} days ago: ${again}`;
  }
  return null;
}

/**
 * Why an approved invoice may not be paid on `day` (D14 (a): "again on payment day"; H1): what blocks a
 * payment to the haulier now - worked out again, it may have changed since the approval - and a VAT
 * register check more than 7 days before the day.
 */
export function paymentReasons(p: VatProfile | null, bankAccount: string, party: VatIdentity | null, day: string): string[] {
  const out = invoiceBlockReasons(p, bankAccount, party);
  if (p && czechVatPayer(party)) {
    if (!p.vatCheckedAt) out.push("The VAT register has never been checked for this haulier: check it before paying");
    else if (p.vatCheckedAt < addDays(day, -VAT_CHECK_FRESH_DAYS)) {
      out.push(`The VAT register was last checked on ${formatDay(p.vatCheckedAt)}, more than ${VAT_CHECK_FRESH_DAYS} days before the payment: check it again`);
    }
  }
  return out;
}

/** The profile parts the auto-approval hold reads: the last bank-account change. */
export type BankChange = Pick<
  HaulierProfile,
  "bankAccountsChangedAt" | "bankAccountsChangedBy" | "bankAccountsChangedByUserId" | "bankAccountsConfirmation" | "bankAccountsConfirmedBy"
>;

/**
 * Why an invoice that matches exactly may still not approve itself (owner decisions 6 and 7):
 * the haulier's bank accounts changed in the last 30 days, the user who changed them is the one
 * entering the invoice, or a line's trip / partner delivery was repriced after its order went out.
 * `enteredBy`: the users entering or saving the invoice. Empty = it may approve itself.
 */
export function autoApprovalHolds(p: (BankChange & Partial<Pick<HaulierProfile, "blocked" | "blockKind" | "blockReason">>) | null, enteredBy: (string | null)[], now: Date, repriced: string[]): string[] {
  const out: string[] = [];
  if (p?.bankAccountsChangedAt) {
    const changed = new Date(p.bankAccountsChangedAt);
    const who = p.bankAccountsChangedBy ? ` by ${p.bankAccountsChangedBy}` : "";
    if (now.getTime() < bankHoldUntil(changed).getTime()) {
      // The approving manager sees how the account was confirmed: the answer to a fake "our account changed" e-mail.
      const confirmed = bankConfirmationNote(p.bankAccountsConfirmation ?? "", p.bankAccountsConfirmedBy ?? "");
      out.push(
        `The haulier's bank accounts were changed${who} on ${formatDay(changed.toISOString().slice(0, 10))}, less than ${BANK_HOLD_DAYS} days ago (${confirmed}): a manager must approve the payment`,
      );
    }
    if (p.bankAccountsChangedByUserId && enteredBy.includes(p.bankAccountsChangedByUserId)) {
      out.push("The user who last changed the haulier's bank accounts also entered this invoice: a manager must approve the payment");
    }
  }
  if (p?.blocked && !holdsPayments(p)) out.push(`The haulier is blocked${p.blockReason ? `: ${p.blockReason}` : ""}: a manager must approve the payment`);
  for (const r of repriced) out.push(`${r}: the price was changed after the order went out: a manager must approve the payment`);
  return out;
}

/**
 * Why this manager may not approve the invoice's payment, or null: they raised the price of one of its lines after the
 * order went out (Owl Council 4, K20) - the app says yes to a price, another person to paying it.
 */
export function priceRaisedRefusal(userId: string, lines: readonly { ref: string; raisedBy: readonly string[] }[]): string | null {
  const own = userId ? lines.filter((l) => l.raisedBy.includes(userId)).map((l) => l.ref) : [];
  return own.length ? `You raised the price of ${own.join(", ")} after the order went out: another manager approves this invoice` : null;
}

/** A line's claims as the hold and the payment read them (Owl Council 3, D15), in the claim's currency. */
export interface LineClaimState {
  ref: string;
  /** Open in the job's claims file (or not filed there yet), in the price's currency (`openCurrency`) */
  open: number;
  openCurrency: string;
  /** What the haulier owes back on an approved line: claims accepted since, less what the line took off and the credit notes give; in the line's currency */
  owed: number;
  currency: string;
  /** Of `owed`, what was above the expected cost and "claimed back from the haulier" at the approval (Test Council S11-Q1 (b)); 0 when none */
  claimedBack?: number;
  /** What credit notes entered but not approved yet would give back on the line (Test Council S7-13): owed until a manager approves them */
  waiting?: number;
}

/**
 * What a line was approved above its expected cost when the manager's decision was "claimed back from the
 * haulier" (Test Council S11-Q1 (b)): the haulier owes it back, as it owes an accepted claim - Mark paid
 * warns, and the credit note for exactly it approves itself. 0 for any other decision.
 */
export const claimedBackOnLine = (l: { invoiced: number; expected: number; rate?: number | null }, decision: { action: string } | null | undefined): number => {
  const above = Math.round((l.invoiced - l.expected) * 100) / 100;
  // A converted line within its rounding was never "above" (differenceDecision linesAbove; Test Council S7-16): nothing is owed back on it.
  if (l.rate && cents(above) <= CONVERTED_TOLERANCE_CENTS) return 0;
  return decision?.action === "CLAIM" && above >= 0.01 ? above : 0;
};

const amountText = (amount: number, currency: string) => `${amount.toFixed(2)} ${currency}`;

/**
 * A line whose trip or partner delivery has a claim open in the job's claims file (Owl Council 3, D15):
 * the payment waits until the claim is accepted (then taken off the expected cost), rejected or withdrawn.
 */
export function claimHolds(lines: Pick<LineClaimState, "ref" | "open" | "currency">[]): string[] {
  return lines
    .filter((l) => l.open > 0)
    .map((l) => `A claim of ${amountText(l.open, l.currency)} on ${l.ref} is open in the job's claims file: the payment waits until it is accepted, rejected or withdrawn there`);
}

/**
 * A line whose trip or partner delivery had a claim a manager decided, given up since in the job's claims file -
 * rejected, withdrawn, deleted or lowered there (Test Council S7-02). The full price is due, but the invoice never
 * approves itself on it: a manager approves the payment, with a reason - never the one who entered the invoice
 * (FOUR_EYES), nor the one who gave the claim up in the claims file (claimGivenUpRefusal) - so nobody both gives a
 * claim up and releases the money alone.
 */
export function claimGivenUpHolds(lines: { ref: string; givenUp: number; currency: string }[]): string[] {
  return lines
    .filter((l) => l.givenUp > 0)
    .map((l) => `A claim on ${l.ref} was rejected, withdrawn, deleted or lowered in the job's claims file (${amountText(l.givenUp, l.currency)} no longer claimed): a manager must approve the payment`);
}

/**
 * Why `userId` may not approve the full payment of these lines: a claim on one of them was given up in the job's claims
 * file - by them (Test Council S7-02). Null when they gave none up, or who did is not known (a claim changed before it was kept).
 */
export function claimGivenUpRefusal(userId: string, lines: { ref: string; givenUp: number; givenUpBy: readonly string[] }[]): string | null {
  const gaveUp = userId ? lines.find((l) => l.givenUp > 0 && l.givenUpBy.includes(userId)) : undefined;
  return gaveUp ? `You gave up the claim on ${gaveUp.ref} in the job's claims file: another manager approves its full payment` : null;
}

/** What the haulier owes back on an approved line: what is accepted now, less what the line took off and the credit notes give. Never below 0. */
export const creditOwed = (acceptedNow: number, takenOff: number, credited: number): number => Math.max(0, Math.round((acceptedNow - takenOff - credited) * 100) / 100);

export const CLAIMS_NOT_READ = "The jobs' claims files could not be read just now: check the claims on its trips before paying";

/** One line of a credit note against its invoice's line for the same trip or delivery (Owl Council 3, F4 · H4 · F7). */
export interface CreditLineCheck {
  ref: string;
  /** The invoice line's amount */
  invoiced: number;
  /** What the invoice line took off for claims accepted before its approval */
  claimed: number;
  /** What is accepted in the job's claims file now */
  acceptedNow: number;
  /** What the invoice's other credit notes give back on it (approved, and still open) */
  otherCredits: number;
  /** What this credit note gives back on it */
  credited: number;
}

/**
 * A credit note's line checked (n: its number): above 0, and never more than its invoice line still holds after the other
 * credit notes. Expected back: the credit owed for the claims accepted since the invoice was approved - a credit note for
 * anything else (a price put right) is a difference a manager approves.
 */
export function creditLine(c: CreditLineCheck, n: number): { expected: number; room: number } {
  const room = Math.round((c.invoiced - c.otherCredits) * 100) / 100;
  if (!(c.credited > 0)) throw bad(`Line ${n}: what the credit note gives back on ${c.ref} must be above 0`);
  if (cents(c.credited) > cents(room)) {
    throw bad(`Line ${n}: ${c.ref} can be given back at most ${room.toFixed(2)} (its line on the invoice, less the credit notes already entered)`);
  }
  return { room, expected: Math.min(room, creditOwed(c.acceptedNow, c.claimed, c.otherCredits)) };
}

/** The haulier's invoice number a trip's real cost carries once credit notes gave part of it back (at most 100 characters). */
export function creditedLabel(invoiceNumber: string, creditNumbers: string[]): string {
  const full = `${invoiceNumber} less ${creditNumbers.join(", ")}`;
  if (full.length <= 100) return full;
  return `${invoiceNumber} less ${creditNumbers.length} credit notes`.slice(0, 100);
}

/**
 * Why an approved invoice should not be paid yet because of its claims (D15): one open in the claims file, or a credit
 * owed back for a claim accepted after the approval (pay it less that, or enter the haulier's credit note first). `null`
 * lines: the claims files could not be read.
 */
export function claimPayReasons(lines: LineClaimState[] | null): string[] {
  if (lines === null) return [CLAIMS_NOT_READ];
  return [
    ...lines.filter((l) => l.open > 0).map((l) => `A claim of ${amountText(l.open, l.openCurrency)} on ${l.ref} is open in the job's claims file: wait for its answer before paying`),
    ...lines
      .filter((l) => l.owed > 0)
      .map((l) =>
        (l.waiting ?? 0) > 0
          ? `A credit of ${amountText(l.owed, l.currency)} is owed for ${l.ref} (${owedWhy(l)}): its credit note of ${amountText(l.waiting ?? 0, l.currency)} is entered but not approved yet — a manager approves it first, or pay the invoice less the credit`
          : `A credit of ${amountText(l.owed, l.currency)} is owed for ${l.ref} (${owedWhy(l)}): enter the haulier's credit note, or pay the invoice less it`,
      ),
  ];
}

/** Where a line's credit owed comes from, in words. */
const owedWhy = (l: LineClaimState): string => {
  const back = l.claimedBack ?? 0;
  if (back <= 0) return "a claim accepted after the approval";
  return cents(l.owed) <= cents(back) ? "what was above the expected cost, claimed back from the haulier at the approval" : "claimed back from the haulier at the approval, and a claim accepted since";
};

/** A consignment a line's payment waits for: its POD and its open delivery exceptions (Owl Council 3, D12). */
export interface PodProof {
  ref: string;
  podReceivedAt: Date | null;
  podCheckedAt: Date | null;
  openExceptions: number;
  /**
   * Set for a consignment an LTL pick-up run brought in (Test Council S6-02): its proof is our warehouse's gate-in,
   * not a POD - `gateInAt` null while the warehouse has not gated the goods in. `openExceptions` then counts the
   * exceptions recorded on its pick-up leg.
   */
  pickup?: { gateInAt: Date | null };
  /** POD received is stamped but no POD file is on record - a manager's stamp without one (Test Council S6-Q2 (c)) */
  noFile?: boolean;
}

/**
 * Why a line's trip or partner delivery is not proven to us yet (Owl Council 3, D12; F3 · H3 · C1): a
 * consignment's POD not in, or not checked by our team, or one of its delivery exceptions open. Like
 * the other holds, it stops the invoice approving itself; a manager may approve the payment anyway,
 * with the reason. A pick-up run waits for our warehouse's gate-in of every consignment it carried and for the
 * exceptions recorded on its pick-ups (Test Council S6-02); a line haul has none (it cannot leave before the gate-in).
 */
export function podHolds(consignments: PodProof[]): string[] {
  const out: string[] = [];
  for (const c of [...consignments].sort((a, b) => a.ref.localeCompare(b.ref))) {
    // A pick-up run is proven by our warehouse's gate-in of what it carried, never by the haulier's own "Arrived" (Test Council S6-02).
    if (c.pickup) {
      if (!c.pickup.gateInAt) out.push(NO_GATE_IN(c.ref));
    } else if (!c.podReceivedAt) out.push(NO_POD(c.ref));
    else if (!c.podCheckedAt) out.push(POD_UNCHECKED(c.ref));
    // A POD stamped with no file to look at never lets the invoice approve itself (Test Council S6-Q2 (c)).
    else if (c.noFile) out.push(NO_POD_FILE(c.ref));
    if (c.openExceptions > 0) out.push(EXCEPTION_OPEN(c.ref));
  }
  // A consignment on two lines of one invoice (its pick-up run and its delivery run) says a shared reason once.
  return [...new Set(out)];
}

const NO_GATE_IN = (ref: string) => `${ref}: our warehouse has not gated the goods in yet: a manager must approve the payment`;
const NO_POD_FILE = (ref: string) => `${ref}: POD received was stamped without a POD file on record: a manager must approve the payment`;
const NO_POD = (ref: string) => `${ref}: no POD is in yet: a manager must approve the payment`;
const POD_UNCHECKED = (ref: string) => `${ref}: our team has not checked the POD yet: a manager must approve the payment`;
const EXCEPTION_OPEN = (ref: string) => `${ref}: a delivery exception is open: a manager must approve the payment`;

const POD_HOLD = /: (no POD is in yet|our team has not checked the POD yet|a delivery exception is open|our warehouse has not gated the goods in yet|POD received was stamped without a POD file on record): a manager must approve the payment$/;

/** Whether a hold reason is one of the POD's (podHolds): those are read again from the consignments, never trusted as saved. */
export const isPodHold = (hold: string): boolean => POD_HOLD.test(hold);

/**
 * An invoice's hold reasons with the POD ones as they are NOW (Test Council S6-01, Review 3 R3A-1): the ones saved on
 * the day it was typed are dropped and today's put in their place. So an open invoice shows what is really open - a POD
 * that came in since is no longer said to be missing, one voided since is - and a manager's approval stores the POD
 * holds of that moment, which is what "Do not pay yet" later compares with.
 */
export const withPodHoldsNow = (saved: readonly string[], consignments: PodProof[]): string[] => [...saved.filter((h) => !isPodHold(h)), ...podHolds(consignments)];

/** Whether two lists of hold reasons name the same POD holds (the order aside). */
export function samePodHolds(a: readonly string[], b: readonly string[]): boolean {
  const x = a.filter(isPodHold).sort();
  const y = b.filter(isPodHold).sort();
  return x.length === y.length && x.every((h, i) => h === y[i]);
}

/** The approval is refused when the POD holds the manager was shown are not today's (Review 3 R3A-1): the reason must cover what is really open. */
export const POD_CHANGED = "The POD or the delivery exceptions of this invoice changed since you opened it: reload the invoice and look again at what holds it";

/**
 * Why an approved invoice should not be paid yet because of its proof of delivery (Test Council S6-01; Owl
 * Council 3, D12: the haulier is paid after a POD our team accepted and with no open exception): a POD taken
 * back, or a delivery exception opened, since the approval. `heldAtApproval`: the hold reasons the invoice was
 * approved with - what a manager approved knowingly (no POD yet, an exception open) is not said again.
 */
export function podPayReasons(consignments: PodProof[], heldAtApproval: readonly string[]): string[] {
  const out: string[] = [];
  for (const c of [...consignments].sort((a, b) => a.ref.localeCompare(b.ref))) {
    // A pick-up run's consignment: the gate-in taken back by our warehouse since the approval (Test Council S6-02).
    if (c.pickup) {
      if (!c.pickup.gateInAt && !heldAtApproval.includes(NO_GATE_IN(c.ref))) {
        out.push(`${c.ref}: our warehouse took its gate-in back after the approval: wait for the gate-in before paying`);
      }
      if (c.openExceptions > 0 && !heldAtApproval.includes(EXCEPTION_OPEN(c.ref))) {
        out.push(`${c.ref}: an exception on its pick-up was opened after the approval: wait for a manager's decision on it before paying`);
      }
      continue;
    }
    const before = heldAtApproval.includes(NO_POD(c.ref)) ? 2 : heldAtApproval.includes(POD_UNCHECKED(c.ref)) ? 1 : 0;
    const now = !c.podReceivedAt ? 2 : !c.podCheckedAt ? 1 : 0;
    if (now > before) {
      out.push(
        now === 2
          ? `${c.ref}: its POD was taken back after the approval and none is in: wait for a POD our team has checked before paying`
          : `${c.ref}: its POD was changed after the approval and our team has not checked it: check the POD before paying`,
      );
    }
    if (c.openExceptions > 0 && !heldAtApproval.includes(EXCEPTION_OPEN(c.ref))) {
      out.push(`${c.ref}: a delivery exception was opened after the approval: wait for a manager's decision on it before paying`);
    }
  }
  return out;
}

export const FOUR_EYES = "Who entered or changed this invoice, or last changed the haulier's bank accounts, cannot approve its payment: another manager must";

// ---- the invoice's own papers (Owl Council 3, step 3 part 2: D16, F7, D12) ---------------------

/** The Czech VAT rate of road freight. */
export const VAT_RATE_CZ = 0.21;
/** Above this gross total in CZK a second person approves the payment, an exact match too (D16): the ceiling of what approves itself (Owl Council 4, K22). */
export const SECOND_PERSON_ABOVE_CZK = 50_000;
export const COPY_NEEDED = "No copy of the invoice is attached: attach it - no payment is approved without it";
export const DUZP_NEEDED = "No DUZP (date of taxable supply) is entered: enter it - no payment is approved without it";
export const APPROVE_NEEDS_PAPERS = "Attach the copy of the invoice and enter its DUZP before approving the payment";
const SECOND_PERSON = `Above ${SECOND_PERSON_ABOVE_CZK.toLocaleString("en-US")} CZK: a second person must approve the payment`;
const NO_RATE = "The ČNB rate of the invoice's day could not be read: a second person must approve the payment";

/**
 * Why the invoice may not approve itself on its own papers: no copy attached; no DUZP on a VAT payer's
 * invoice; above 50,000 CZK (gross, an EUR one at the ČNB rate; null = the rate could not be read).
 */
export function paperHolds(p: { hasCopy: boolean; duzp: string | null; vatPayer: boolean; grossCzk: number | null }): string[] {
  const out: string[] = [];
  if (!p.hasCopy) out.push(COPY_NEEDED);
  if (p.vatPayer && !p.duzp) out.push(DUZP_NEEDED);
  if (p.grossCzk === null) out.push(NO_RATE);
  else if (cents(p.grossCzk) > cents(SECOND_PERSON_ABOVE_CZK)) out.push(SECOND_PERSON);
  return out;
}

/**
 * Why an approved invoice should not be paid yet on its own papers (Test Council S6-09 (b)): one approved before the copy
 * and the DUZP were asked for has neither on file, and nothing said so before it was paid.
 */
export function paperPayReasons(p: { hasCopy: boolean; duzp: string | null; vatPayer: boolean }): string[] {
  const out: string[] = [];
  if (!p.hasCopy) out.push("No copy of the invoice is on file: have the paper in hand before paying");
  if (p.vatPayer && !p.duzp) out.push("No DUZP (date of taxable supply) is on file for this VAT payer's invoice: check it on the paper before paying");
  return out;
}

/**
 * Whether a save changes anything a person typed (Test Council S6-08): "Check again" sends the invoice back exactly as
 * it is, and must not make whoever pressed it one of those who entered it - they may then no longer approve it, and
 * with two managers two curious clicks left nobody to approve. A new copy, a figure, a day, the account or a line
 * changed is an entry.
 */
export function sameAsSaved(
  clean: CleanInvoice,
  saved: { invoiceNumber: string; issueDate: string; statedDueDate: string | null; receivedOn: string | null; duzp: string | null; currency: string; totalNet: number; vatAmount: number; totalGross: number; bankAccount: string },
  lines: { targetKind: string; targetId: string; invoiced: number; note: string }[],
): boolean {
  const header =
    clean.invoiceNumber === saved.invoiceNumber &&
    clean.issueDate === saved.issueDate &&
    (clean.dueDate ?? null) === (saved.statedDueDate ?? null) &&
    (saved.receivedOn === null || clean.receivedOn === saved.receivedOn) &&
    (clean.duzp ?? null) === (saved.duzp ?? null) &&
    clean.currency === saved.currency &&
    cents(clean.totalNet) === cents(saved.totalNet) &&
    cents(clean.vatAmount) === cents(saved.vatAmount) &&
    cents(clean.totalGross) === cents(saved.totalGross) &&
    clean.bankAccount === saved.bankAccount;
  if (!header || clean.lines.length !== lines.length) return false;
  const savedOf = new Map(lines.map((l) => [`${l.targetKind}:${l.targetId}`, l]));
  return clean.lines.every((l) => {
    const s = savedOf.get(`${l.targetKind}:${l.targetId}`);
    return !!s && cents(s.invoiced) === cents(l.invoiced) && (s.note ?? "") === l.note;
  });
}

/**
 * The hold of an invoice whose amounts were changed after it was first saved (Review 4, M2). Entry is blind (Test Council
 * S6-Q4 (b)), but once saved the page shows what we expect and the difference: a user could then "correct" 18,900 to the
 * expected 18,000, and the exact match approved itself with the copy on file saying 18,900. A day, the DUZP, the number
 * or the account put right may still approve itself; an amount may not. Kept on the invoice through later saves.
 */
export const AMOUNTS_CORRECTED = "The amounts were corrected after the invoice was first saved: a manager must approve the payment, against the copy";

/**
 * Whether a save changes an amount of an invoice already saved with its lines (Review 4, M2): a line's amount, the
 * lines themselves, or the net, VAT or gross total. An invoice saved without lines yet (a draft) has shown nothing to
 * match: its first amounts are an entry, not a correction.
 */
export function amountsChanged(
  clean: Pick<CleanInvoice, "totalNet" | "vatAmount" | "totalGross" | "lines">,
  saved: { totalNet: number; vatAmount: number; totalGross: number },
  lines: { targetKind: string; targetId: string; invoiced: number }[],
): boolean {
  if (!lines.length) return false;
  if (cents(clean.totalNet) !== cents(saved.totalNet) || cents(clean.vatAmount) !== cents(saved.vatAmount) || cents(clean.totalGross) !== cents(saved.totalGross)) return true;
  if (clean.lines.length !== lines.length) return true;
  const savedOf = new Map(lines.map((l) => [`${l.targetKind}:${l.targetId}`, l.invoiced]));
  return clean.lines.some((l) => {
    const was = savedOf.get(`${l.targetKind}:${l.targetId}`);
    return was === undefined || cents(was) !== cents(l.invoiced);
  });
}

/** Why a manager may not approve the payment yet: the copy, and a VAT payer's DUZP (F7); null when it may. */
export const approvalPapersRefusal = (p: { hasCopy: boolean; duzp: string | null; vatPayer: boolean }): string | null =>
  !p.hasCopy || (p.vatPayer && !p.duzp) ? APPROVE_NEEDS_PAPERS : null;

/** Our due date: the day we received the invoice plus the haulier's agreed payment days; null when the days are not known. */
export function ourDueDate(receivedOn: string, paymentDays: number | null | undefined): string | null {
  return typeof paymentDays === "number" && Number.isInteger(paymentDays) && paymentDays >= 0 ? addDays(receivedOn, paymentDays) : null;
}

/** The invoice asks for payment sooner than our due date (the agreed days from receipt): said, never a hold. */
export function dueDateNote(statedDueDate: string | null, dueDate: string | null, receivedOn: string | null): string | null {
  if (!statedDueDate || !dueDate || !receivedOn || statedDueDate >= dueDate) return null;
  const days = Math.round((Date.parse(`${dueDate}T00:00:00Z`) - Date.parse(`${receivedOn}T00:00:00Z`)) / 86_400_000);
  return `The invoice asks for payment by ${formatDay(statedDueDate)}, sooner than our due date ${formatDay(dueDate)} (${days} days from receipt)`;
}
export const FIGURES_CHANGED = "The expected amounts changed since the invoice was saved (a claim was decided or a price changed): open the invoice and save it again";

/**
 * The lines of an open invoice whose accepted claims are no longer those it was saved with (mock test TRC-2871): a claim
 * decided in the job's claims file since. `claims`: target id → accepted, in the price's currency, as read now; a line
 * priced in EUR on a CZK invoice turns it at the line's own rate, as the save did. Approve refuses such an invoice
 * (FIGURES_CHANGED); this says so on the invoice before anyone tries.
 */
export function claimsDecidedSince(
  lines: { targetId: string; targetRef: string; claimed: number; rate?: number | null }[],
  claims: Map<string, { accepted: number }>,
): string | null {
  const moved = lines.filter((l) => {
    const accepted = Math.round((claims.get(l.targetId)?.accepted ?? 0) * 100) / 100;
    return cents(l.rate ? accepted * l.rate : accepted) !== cents(l.claimed);
  });
  if (!moved.length) return null;
  return `${moved.map((l) => l.targetRef).join(", ")}: a claim was decided since the invoice was saved, so the expected amount changed: press Check again before it is approved`;
}

/** The expected and claimed amounts a line was saved with, against those worked out now. */
export function figuresChanged(
  saved: { targetId: string; expected: number; claimed: number }[],
  now: { input: { targetId: string }; expected: number; claimed: number }[],
): boolean {
  const nowOf = new Map(now.map((r) => [r.input.targetId, r]));
  return saved.some((l) => {
    const n = nowOf.get(l.targetId);
    return !n || cents(n.expected) !== cents(l.expected) || cents(n.claimed) !== cents(l.claimed);
  });
}

/** The haulier as the VAT check reads it (from Customers). */
export interface HaulierVatParty {
  /** VAT id (DIČ); "" when the haulier is not a VAT payer */
  dic: string;
  /** ISO country of the haulier; "" when unknown (taken as CZ) */
  country: string;
}

/**
 * VAT on the invoice that does not fit the haulier's VAT regime - a manager must approve it
 * (it is never a reason to block). A Czech VAT payer charges VAT; a haulier without a VAT id
 * charges none; a VAT payer from another country invoices under reverse charge (no VAT).
 */
export function vatRegimeHolds(party: HaulierVatParty | null, vatAmount: number, totalNet?: number, currency: "CZK" | "EUR" = "CZK"): string[] {
  // Unknown (the haulier is no longer in the Customer Database): nobody has checked its VAT, so the
  // invoice can't approve itself.
  if (!party) return ["The haulier's VAT details could not be read: a manager must check the VAT before the payment"];
  const vat = cents(vatAmount);
  const dic = party.dic.trim().toUpperCase();
  // By the VAT id's prefix first: a company from abroad with a Czech VAT id charges Czech VAT (Test Council S7-11).
  const country = vatCountry(party);
  if (!dic) return vat !== 0 ? ["VAT is charged but the haulier has no VAT id: a manager must approve the payment"] : [];
  if (country === "CZ") {
    if (vat === 0) return ["No VAT on a Czech VAT payer's invoice: a manager must check the VAT before the payment"];
    // A Czech VAT payer's road freight carries 21 % (Owl Council 3, F7): within 1 CZK (5 euro cents) of it.
    if (totalNet !== undefined) {
      const due = Math.round(cents(totalNet) * VAT_RATE_CZ);
      if (Math.abs(vat - due) > (currency === "EUR" ? 5 : 100)) {
        return [`The VAT ${fromCents(vat).toFixed(2)} is not ${VAT_RATE_CZ * 100} % of the net (${fromCents(due).toFixed(2)}): a manager must check the VAT before the payment`];
      }
    }
    return [];
  }
  return vat !== 0 ? [`VAT is charged by a haulier from ${country} (reverse charge expected): a manager must approve the payment`] : [];
}

/** The invoice's account against the haulier's published accounts (the manual list for now). */
export function bankAccountCheck(p: VatProfile | null, bankAccount: string): { published: boolean | null; checkedAt: string | null; note: string } {
  if (!p) return { published: null, checkedAt: null, note: "The haulier has no trucking profile" };
  const published = accountListed(bankAccount, p.bankAccounts ?? []);
  const when = p.vatCheckedAt ? `VAT register last checked on ${formatDay(p.vatCheckedAt)}` : "The VAT register has never been checked";
  // Never checked: the accounts are only the list kept by hand, which the register has not confirmed.
  if (!p.vatCheckedAt) return { published, checkedAt: null, note: `${published ? "Among" : "Not among"} the haulier's accounts typed by hand. ${when}.` };
  return {
    published,
    checkedAt: p.vatCheckedAt,
    note: published ? `Published in the VAT register. ${when}.` : `Not among the haulier's published accounts. ${when}.`,
  };
}

/** One line's numbers as matched (cents kept exact). */
export interface MatchLine {
  expected: number;
  invoiced: number;
  /** How far (in cents) the line may be off and still match: a CZK line against an EUR price may be off by the rounding */
  tolerance?: number;
}

/** A CZK line against an EUR price matches within 1 CZK: the haulier turns the price into CZK and rounds (Owl Council 3, F7). */
export const CONVERTED_TOLERANCE_CENTS = 100;

/** A stored line as the match reads it: a converted one (it has a rate) with its rounding allowed. */
export const matchLineOf = (l: { expected: number; invoiced: number; rate?: number | null }): MatchLine => ({
  expected: l.expected,
  invoiced: l.invoiced,
  tolerance: l.rate ? CONVERTED_TOLERANCE_CENTS : 0,
});

export interface MatchResult {
  status: HaulierInvoiceStatus;
  /** Per line: invoiced − expected */
  lineDifferences: number[];
  /** totalNet − Σ expected */
  difference: number;
  /** Why it is not an exact match (plain English); empty on an exact match */
  mismatches: string[];
}

/**
 * The status an invoice gets: BLOCKED while there is a block reason; DRAFT without lines; else
 * APPROVED when every line and the net total match to the cent (an exact match is approved
 * automatically) and nothing holds it (autoApprovalHolds), NEEDS_APPROVAL on any difference or hold.
 */
export function matchInvoice(totalNet: number, lines: MatchLine[], blockReasons: string[], holdReasons: string[] = []): MatchResult {
  const lineDifferences = lines.map((l) => fromCents(cents(l.invoiced) - cents(l.expected)));
  const expected = lines.reduce((a, l) => a + cents(l.expected), 0);
  const invoiced = lines.reduce((a, l) => a + cents(l.invoiced), 0);
  const difference = fromCents(cents(totalNet) - expected);
  const mismatches: string[] = [];
  lineDifferences.forEach((d, i) => {
    // Exact, but for a converted line's rounding.
    if (Math.abs(cents(d)) > (lines[i]!.tolerance ?? 0)) mismatches.push(`Line ${i + 1}: invoiced ${d > 0 ? "more" : "less"} than expected by ${Math.abs(d).toFixed(2)}`);
  });
  if (cents(totalNet) !== invoiced) mismatches.push(`The net total ${totalNet.toFixed(2)} is not the sum of the lines ${fromCents(invoiced).toFixed(2)}`);
  let status: HaulierInvoiceStatus;
  if (blockReasons.length) status = "BLOCKED";
  else if (!lines.length) status = "DRAFT";
  else status = mismatches.length || holdReasons.length ? "NEEDS_APPROVAL" : "APPROVED";
  return { status, lineDifferences, difference, mismatches };
}

/** The statuses an invoice is still open in (changed, approved or rejected from). */
export const OPEN_STATUSES: HaulierInvoiceStatus[] = ["DRAFT", "NEEDS_APPROVAL", "BLOCKED"];

/**
 * An open invoice's status as it is now, with the haulier's block reasons worked out again
 * (its VAT profile may have been fixed - or broken - since the save). An exact match that is no
 * longer blocked waits for a manager's approval: reading an invoice never approves it.
 */
export function currentStatus(stored: HaulierInvoiceStatus, totalNet: number, lines: MatchLine[], blockReasons: string[]): HaulierInvoiceStatus {
  if (!OPEN_STATUSES.includes(stored)) return stored;
  const { status } = matchInvoice(totalNet, lines, blockReasons);
  return status === "APPROVED" ? "NEEDS_APPROVAL" : status;
}

/**
 * `amount` split like `weights` (the estimate's split), exact to the cent, largest remainder.
 * When the weights cannot split it (none above 0, or a negative one), it all goes to the first part.
 */
export function splitLike(amount: number, weights: number[]): number[] {
  if (!weights.length) return [];
  const total = cents(amount);
  if (weights.some((w) => !Number.isFinite(w) || w < 0) || !weights.some((w) => w > 0)) {
    return weights.map((_, i) => (i === 0 ? fromCents(total) : 0));
  }
  return splitCents(total, weights).map(fromCents);
}

// ---- input --------------------------------------------------------------------------------------

const day = (v: unknown, what: string, required: boolean): string | null => {
  if (v === null || v === undefined || v === "") {
    if (required) throw bad(`${what} is required`);
    return null;
  }
  if (typeof v !== "string" || !isRealYmd(v)) throw bad(`${what} must be a date like 2026-10-15`);
  return v;
};

const money = (v: unknown, what: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) >= 1e12) throw bad(`${what} must be a number`);
  return fromCents(cents(v));
};

/** How far (in cents) a printed gross total may be off net + VAT: a total rounded to whole crowns, or to the cent in EUR (Test Council S6-06). */
export const GROSS_ROUNDING_CENTS: Record<"CZK" | "EUR", number> = { CZK: 50, EUR: 1 };

export interface CleanInvoice {
  invoiceNumber: string;
  invoiceNumberKey: string;
  issueDate: string;
  /** As printed on the invoice */
  dueDate: string | null;
  /** The day we received it: our due date counts from it */
  receivedOn: string;
  duzp: string | null;
  currency: "CZK" | "EUR";
  totalNet: number;
  vatAmount: number;
  totalGross: number;
  bankAccount: string;
  lines: HaulierInvoiceLineInput[];
}

/** An invoice as saved (header and lines); throws invalid_argument saying what is wrong. */
export function cleanInvoiceInput(input: Omit<HaulierInvoiceInput, "haulierCustomerId" | "fileName" | "fileBase64">, today: string = businessDay(new Date())): CleanInvoice {
  const invoiceNumber = typeof input.invoiceNumber === "string" ? input.invoiceNumber.trim() : "";
  if (!invoiceNumber) throw bad("The invoice number is required");
  if (invoiceNumber.length > 50) throw bad("The invoice number can be at most 50 characters long");
  if (input.currency !== "CZK" && input.currency !== "EUR") throw bad("The currency must be CZK or EUR");
  const issueDate = day(input.issueDate, "The issue date", true)!;
  const dueDate = day(input.dueDate, "The due date", false);
  if (dueDate && dueDate < issueDate) throw bad("The due date cannot be before the issue date");
  const receivedOn = day(input.receivedOn, "The day we received the invoice", false) ?? today;
  if (receivedOn < issueDate) throw bad("The day we received the invoice cannot be before its issue date");
  if (receivedOn > today) throw bad("The day we received the invoice cannot be after today");
  const duzp = day(input.duzp, "The DUZP (date of taxable supply)", false);
  const bankAccount = normaliseBankAccount(input.bankAccount);
  if (!bankAccount) throw bad("The bank account must be a valid Czech account (prefix-number/bank) or an IBAN");
  const raw = Array.isArray(input.lines) ? input.lines : [];
  if (raw.length > MAX_INVOICE_LINES) throw bad(`At most ${MAX_INVOICE_LINES} lines are allowed`);
  const totalNet = money(input.totalNet, "The net total");
  const vatAmount = money(input.vatAmount, "The VAT amount");
  const totalGross = money(input.totalGross, "The gross total");
  // As printed: a Czech invoice's total is often rounded to whole crowns ("zaokrouhlení"), so the gross may be off the
  // net plus VAT by the rounding and no more (Test Council S6-06). The three figures are kept as the paper has them.
  if (Math.abs(cents(totalGross) - cents(totalNet) - cents(vatAmount)) > GROSS_ROUNDING_CENTS[input.currency]) {
    throw bad(`The gross total ${totalGross.toFixed(2)} is not the net total plus VAT (${fromCents(cents(totalNet) + cents(vatAmount)).toFixed(2)})`);
  }
  const lines = raw.map((l, i): HaulierInvoiceLineInput => {
    const n = i + 1;
    if (l?.targetKind !== "TRIP" && l?.targetKind !== "PARTNER_LEG") throw bad(`Line ${n}: the target must be a TRIP or a PARTNER_LEG`);
    if (typeof l.targetId !== "string" || !isUuid(l.targetId)) throw bad(`Line ${n}: unknown trip or delivery`);
    const note = typeof l.note === "string" ? l.note.trim() : "";
    if (note.length > 500) throw bad(`Line ${n}: the note can be at most 500 characters long`);
    return { targetKind: l.targetKind, targetId: l.targetId.toLowerCase(), invoiced: money(l.invoiced, `Line ${n}: the invoiced amount`), note };
  });
  const keys = lines.map((l) => `${l.targetKind}:${l.targetId}`);
  if (new Set(keys).size !== keys.length) throw bad("A trip or delivery is listed twice");
  return {
    invoiceNumber,
    invoiceNumberKey: invoiceNumberKey(invoiceNumber),
    issueDate,
    dueDate,
    receivedOn,
    duzp,
    currency: input.currency,
    totalNet,
    vatAmount,
    totalGross,
    bankAccount,
    lines,
  };
}

/** A manager's reason (approve / reject): 3 to 500 characters. */
export function cleanReason(v: unknown, what: string): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length < 3 || s.length > MAX_REASON) throw bad(`Give a reason for the ${what} (3 to ${MAX_REASON} characters)`);
  return s;
}

// ---- payments read back from the bank (Owl Council 4, step 8) ---------------------------------------

/** What the bank paid is not what the documents come to (invoices less credit notes); null when it is, to the cent. */
export function bankSumReason(documents: number, paid: number, currency: string): string | null {
  const off = Math.round((paid - documents) * 100) / 100;
  if (off === 0) return null;
  return `The bank paid ${paid.toFixed(2)} ${currency}, the invoices chosen come to ${documents.toFixed(2)} ${currency}: ${Math.abs(off).toFixed(2)} ${currency} ${off < 0 ? "less" : "more"} was paid`;
}

/** The money went to another account than the invoice's; null when it is the same, or the bank did not name one the app can read. */
export function bankAccountReason(paidTo: string, invoiceAccount: string): string | null {
  const to = normaliseBankAccount(paidTo);
  const asked = normaliseBankAccount(invoiceAccount);
  if (!to || !asked || to === asked) return null;
  return `The money went to account ${to}, the invoice asks for ${asked}`;
}
