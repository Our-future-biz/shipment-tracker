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

/** The invoice number as compared for duplicates: capitals, no spaces. */
export const invoiceNumberKey = (n: string): string => n.replace(/\s+/g, "").toUpperCase();

/** The profile parts the VAT check reads (null = the haulier has no trucking profile). */
export type VatProfile = Pick<HaulierProfile, "vatUnreliable" | "bankAccountPublished" | "bankAccounts" | "blocked" | "blockReason" | "vatCheckedAt">;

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
  const dic = party.dic.trim().toUpperCase();
  if (!dic) return false;
  return (party.country.trim().toUpperCase() || dic.slice(0, 2) || "CZ").slice(0, 2) === "CZ";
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
  `Bank account ${bankAccount} is not one of the haulier's bank accounts on file: confirm it with the haulier on a phone number we already have, then a manager adds it to the haulier's accounts`;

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
  if (p.blocked) out.push(p.blockReason ? `The haulier is blocked: ${p.blockReason}` : "The haulier is blocked");
  return out;
}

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
export function autoApprovalHolds(p: BankChange | null, enteredBy: (string | null)[], now: Date, repriced: string[]): string[] {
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
  for (const r of repriced) out.push(`${r}: the price was changed after the order went out: a manager must approve the payment`);
  return out;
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
}

/**
 * What a line was approved above its expected cost when the manager's decision was "claimed back from the
 * haulier" (Test Council S11-Q1 (b)): the haulier owes it back, as it owes an accepted claim - Mark paid
 * warns, and the credit note for exactly it approves itself. 0 for any other decision.
 */
export const claimedBackOnLine = (l: { invoiced: number; expected: number }, decision: { action: string } | null | undefined): number => {
  const above = Math.round((l.invoiced - l.expected) * 100) / 100;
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
 * approves itself on it: a manager approves the payment, with a reason, and never the one who entered the invoice
 * (FOUR_EYES) - so nobody both gives a claim up and releases the money alone.
 */
export function claimGivenUpHolds(lines: { ref: string; givenUp: number; currency: string }[]): string[] {
  return lines
    .filter((l) => l.givenUp > 0)
    .map((l) => `A claim on ${l.ref} was rejected, withdrawn, deleted or lowered in the job's claims file (${amountText(l.givenUp, l.currency)} no longer claimed): a manager must approve the payment`);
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
      .map((l) => `A credit of ${amountText(l.owed, l.currency)} is owed for ${l.ref} (${owedWhy(l)}): enter the haulier's credit note, or pay the invoice less it`),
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
}

/**
 * Why a line's trip or partner delivery is not proven to us yet (Owl Council 3, D12; F3 · H3 · C1): a
 * consignment's POD not in, or not checked by our team, or one of its delivery exceptions open. Like
 * the other holds, it stops the invoice approving itself; a manager may approve the payment anyway,
 * with the reason. A pick-up run or line haul has none: our warehouse's gate-in is its proof.
 */
export function podHolds(consignments: PodProof[]): string[] {
  const out: string[] = [];
  for (const c of [...consignments].sort((a, b) => a.ref.localeCompare(b.ref))) {
    if (!c.podReceivedAt) out.push(NO_POD(c.ref));
    else if (!c.podCheckedAt) out.push(POD_UNCHECKED(c.ref));
    if (c.openExceptions > 0) out.push(EXCEPTION_OPEN(c.ref));
  }
  return out;
}

const NO_POD = (ref: string) => `${ref}: no POD is in yet: a manager must approve the payment`;
const POD_UNCHECKED = (ref: string) => `${ref}: our team has not checked the POD yet: a manager must approve the payment`;
const EXCEPTION_OPEN = (ref: string) => `${ref}: a delivery exception is open: a manager must approve the payment`;

const POD_HOLD = /: (no POD is in yet|our team has not checked the POD yet|a delivery exception is open): a manager must approve the payment$/;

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
/** Above this gross total in CZK a second person approves the payment, an exact match too (D16). */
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
  const country = (party.country.trim().toUpperCase() || dic.slice(0, 2) || "CZ").slice(0, 2);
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
  if (cents(totalNet) + cents(vatAmount) !== cents(totalGross)) {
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
