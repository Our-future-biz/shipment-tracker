import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { trucking } from "~encore/clients";
import { customerRepository } from "../repositories/customer.repository";
import { isSupplier, type CustomerItem, type CustomerRole, type SupplierTerms } from "../interfaces/interfaces";
import type { CustomerRecord, NewCustomerRecord } from "../schemas/customer.schema";
import { toCustomerItem } from "../lib/mappers";
import { dateInput } from "../lib/dates";
import { canManageSupplierTerms } from "../../../lib/salesPolicy";
import { bankAccountAdded, normaliseBankAccount } from "../../../lib/bankAccount";
import { businessDay } from "../../../lib/businessDate";
import { userEmailOf } from "../../../lib/companyUsers";
import { isUuid } from "../../../lib/uuid";
import { readVatRegister, registerDigits, type VatRegisterEntry } from "../../../lib/vatRegister";

/** What the automatic VAT register check found for one supplier (Owl Council 3, D14 (b)). */
export interface VatRegisterCheck {
  customerId: string;
  dic: string;
  /** reliable / unreliable / not_found in the register; no_czech_dic: nothing to ask; terms_not_set: a haulier whose terms are Trucking's alone */
  result: "reliable" | "unreliable" | "not_found" | "no_czech_dic" | "terms_not_set";
  accounts: string[];
  /** The day written as the check's; null when nothing was written */
  checkedOn: string | null;
}

/** How an account the register lists was confirmed, as an added one's confirmation is kept. */
export const REGISTER_CONFIRMATION = "Published in the Czech VAT register (read automatically)";
export const REGISTER_CONFIRMED_BY = "Czech VAT register";

/** A supplier's terms and checks as a save sends them, every field. */
export interface SupplierTermsInput {
  /** null while nobody has set them (a haulier needs them: Trucking pays by them) */
  paymentDays: number | null;
  /** an ISO code, or "" while not set (a haulier's is CZK or EUR) */
  currency: string;
  vatUnreliable: boolean;
  bankAccountPublished: boolean;
  /** yyyy-mm-dd, or "" when never checked */
  vatCheckedAt: string;
  bankAccounts: string[];
  /** The editor started from Trucking's copy (supplierTermsFromTrucking was true when the page read them). */
  fromTrucking?: boolean;
  /** How an account added in this save was confirmed (e.g. "called back the number we already had"): needed when one is added. */
  bankAccountConfirmation?: string;
  /** Who confirmed it (a name): needed when an account is added. */
  bankAccountConfirmedBy?: string;
  /**
   * The company's updatedAt (ISO) as the editor read it: a save on top of a change made meanwhile is refused, so a
   * newer save - an account just added - is not overwritten (mock test TRC-1486). The app's editor always sends it.
   */
  updatedAt?: string;
}

/** A save made from terms older than the stored ones. */
export const TERMS_CONFLICT = "These terms were changed by someone else. Reload and try again.";

export interface TermsActor {
  userID: string;
  role: string;
}

/** A haulier's terms as its page shows them, and where from. */
export interface ShownTerms {
  terms: SupplierTerms;
  /** Never saved here: these are Trucking's copy. */
  fromTrucking: boolean;
  /** Never saved here, and Trucking's copy could not be read: they must not be edited until it can. */
  truckingUnavailable: boolean;
}

interface CleanTerms {
  paymentDays: number | null;
  currency: string | null;
  vatUnreliable: boolean;
  bankAccountPublished: boolean;
  vatCheckedAt: string | null;
  bankAccounts: string[];
}

/** An account added: when, by whom (the save's user), and how and by whom it was confirmed. */
interface BankChange {
  at: Date;
  byUserId: string | null;
  by: string;
  how: string;
  confirmedBy: string;
}

export const MAX_CONFIRMATION = 300;
export const MAX_CONFIRMED_BY = 120;

/**
 * How an added account was confirmed, and by whom (Owl Council 3, F2·H1·C6): both are needed whenever a save adds
 * an account, for any supplier - the fake "our bank account changed" e-mail is answered by calling back a
 * number we already had, never one from that e-mail.
 */
export function bankConfirmation(input: Pick<SupplierTermsInput, "bankAccountConfirmation" | "bankAccountConfirmedBy">): { how: string; confirmedBy: string } {
  const how = (input.bankAccountConfirmation ?? "").trim();
  const confirmedBy = (input.bankAccountConfirmedBy ?? "").trim();
  if (!how || !confirmedBy) {
    throw APIError.invalidArgument(
      "A new bank account needs its confirmation: say how it was confirmed (for example, called back on a number we already had, not one from the e-mail) and who confirmed it",
    );
  }
  if (how.length > MAX_CONFIRMATION) throw APIError.invalidArgument(`How the account was confirmed is at most ${MAX_CONFIRMATION} characters`);
  if (confirmedBy.length > MAX_CONFIRMED_BY) throw APIError.invalidArgument(`Who confirmed the account is at most ${MAX_CONFIRMED_BY} characters`);
  return { how, confirmedBy };
}

/** The stamp as Trucking takes it. */
const sentChange = (c: BankChange | null) => c && { at: c.at.toISOString(), byUserId: c.byUserId, by: c.by, how: c.how, confirmedBy: c.confirmedBy };

/** Trucking's copy of a haulier's terms, with when and by whom an account was last added there. */
type TruckingTerms = NonNullable<Awaited<ReturnType<typeof trucking._internalHaulierTermsGet>>["haulier"]>;

/** The currencies Trucking pays a haulier in (its invoices are in these only). */
export const HAULIER_CURRENCIES = ["CZK", "EUR"] as const;

/**
 * The input as stored: whole days 0–365 or none, a currency code or none, a real day not after today
 * (`today`, yyyy-mm-dd: a check in the future would silence the "check due" warnings), every account a
 * valid one, each once.
 */
export function cleanTerms(input: SupplierTermsInput, today: string): CleanTerms {
  if (input.paymentDays !== null && (!Number.isInteger(input.paymentDays) || input.paymentDays < 0 || input.paymentDays > 365)) {
    throw APIError.invalidArgument("Payment days must be a whole number between 0 and 365");
  }
  const currency = input.currency.trim().toUpperCase();
  if (currency && !/^[A-Z]{3}$/.test(currency)) throw APIError.invalidArgument(`"${input.currency}" is not a currency code`);
  const vatCheckedAt = dateInput(input.vatCheckedAt, "vatCheckedAt") ?? null;
  if (vatCheckedAt && vatCheckedAt > today) throw APIError.invalidArgument("The VAT register check cannot be after today");
  const accounts: string[] = [];
  for (const raw of input.bankAccounts) {
    const account = normaliseBankAccount(raw);
    if (!account) throw APIError.invalidArgument(`"${raw}" is neither a Czech bank account nor an IBAN`);
    if (!accounts.includes(account)) accounts.push(account);
  }
  return {
    paymentDays: input.paymentDays,
    currency: currency || null,
    vatUnreliable: input.vatUnreliable,
    bankAccountPublished: input.bankAccountPublished,
    vatCheckedAt,
    bankAccounts: accounts,
  };
}

/** A haulier's terms reach Trucking whole: Trucking pays by its days and in CZK or EUR. */
function haulierTerms(terms: CleanTerms) {
  if (terms.paymentDays === null) throw APIError.invalidArgument("A haulier needs its payment days: Trucking pays its invoices by them");
  if (!terms.currency || !(HAULIER_CURRENCIES as readonly string[]).includes(terms.currency)) {
    throw APIError.invalidArgument("A haulier is paid in CZK or EUR: Trucking's haulier invoices are in those");
  }
  return { ...terms, paymentDays: terms.paymentDays, currency: terms.currency as (typeof HAULIER_CURRENCIES)[number] };
}

const termsOfRow = (r: CustomerRecord): CleanTerms => ({
  paymentDays: r.supplierPaymentDays,
  currency: r.supplierCurrency,
  vatUnreliable: r.supplierVatUnreliable,
  bankAccountPublished: r.supplierBankAccountPublished,
  vatCheckedAt: r.supplierVatCheckedAt,
  bankAccounts: r.supplierBankAccounts,
});

/**
 * Nothing of the terms set: each one still as a new company has it. Not the payment days alone - a supplier
 * that is no haulier may keep its VAT checks and accounts without them (K7).
 */
const nothingSet = (t: Pick<CleanTerms, "paymentDays" | "vatUnreliable" | "bankAccountPublished" | "bankAccounts"> & { currency: string | null; vatCheckedAt: string | null }) =>
  t.paymentDays === null && !t.currency && !t.vatUnreliable && !t.bankAccountPublished && !t.vatCheckedAt && t.bankAccounts.length === 0;

/** Terms never saved here: a haulier's are then still Trucking's alone (until the one-off copy, E2). */
const unsetHere = (r: CustomerRecord) => nothingSet(termsOfRow(r));

/** The values of Trucking's copy as stored here. */
const fromTruckingValues = (h: TruckingTerms): Partial<NewCustomerRecord> => ({
  supplierPaymentDays: h.paymentDays,
  supplierCurrency: h.currency,
  supplierVatUnreliable: h.vatUnreliable,
  supplierBankAccountPublished: h.bankAccountPublished,
  supplierVatCheckedAt: h.vatCheckedAt,
  supplierBankAccounts: h.bankAccounts,
  ...(h.bankAccountsChange
    ? {
        supplierBankAccountsChangedAt: new Date(h.bankAccountsChange.at),
        supplierBankAccountsChangedByUserId: h.bankAccountsChange.byUserId,
        supplierBankAccountsChangedBy: h.bankAccountsChange.by,
        supplierBankAccountsConfirmation: h.bankAccountsChange.how,
        supplierBankAccountsConfirmedBy: h.bankAccountsChange.confirmedBy,
      }
    : {}),
});

async function truckingTermsOf(customerId: string): Promise<TruckingTerms | null> {
  return (await trucking._internalHaulierTermsGet({ customerId })).haulier;
}

/** The values to store with a save or a role change that adds or keeps an account's hold stamp. */
const stampValues = (bankChange: BankChange | null): Partial<NewCustomerRecord> =>
  bankChange
    ? {
        supplierBankAccountsChangedAt: bankChange.at,
        supplierBankAccountsChangedByUserId: bankChange.byUserId,
        supplierBankAccountsChangedBy: bankChange.by,
        supplierBankAccountsConfirmation: bankChange.how,
        supplierBankAccountsConfirmedBy: bankChange.confirmedBy,
      }
    : {};

// A supplier's payment terms and VAT / bank checks (Council Outlay 7, step 6b): edited here only, by a
// manager. A haulier's are copied to Trucking in the same save, before they are stored here, so a save
// Trucking cannot take is not kept either. Saves of one company run one after the other (its row is
// locked), so Trucking gets them in the order they are stored here.
//
// Why that one call is made with the row locked (the only call to another service that is): Trucking's
// copy must be the one stored here. Sent before the lock, two saves at once could reach Trucking in the
// other order than they are stored here, and Trucking would pay by the older terms; sent after the commit
// (an outbox), a save Trucking refuses - a currency it does not pay in - would already be kept here, and
// the manager would not be told. The lock is the one supplier's row, held for that one call; what waits
// for it is another write of the same supplier. Everything else from other services - who saves, and
// Trucking's copy a first save starts from - is read before the lock and re-checked under it.
class SupplierTermsService {
  async set(companyId: string, customerId: string, actor: TermsActor, input: SupplierTermsInput): Promise<CustomerItem> {
    if (!canManageSupplierTerms(actor.role)) throw APIError.permissionDenied("Only a manager can change a supplier's payment terms and VAT / bank details");
    const terms = cleanTerms(input, businessDay(new Date()));
    const readAt = input.updatedAt === undefined ? null : Date.parse(input.updatedAt);
    if (readAt !== null && Number.isNaN(readAt)) throw APIError.invalidArgument("updatedAt must be the time the company was read");
    const by = await userEmailOf(actor.userID);
    // A haulier's first save here starts from what Trucking holds (K1): an account Trucking already lists is
    // not new, and when it was added there stays known. Read before the row is locked (see above).
    const unlocked = await customerRepository.getByIdForCompany(customerId, companyId);
    if (!unlocked) throw APIError.notFound("Customer not found");
    const copyRead = unlocked.roles.includes("haulier") && unsetHere(unlocked);
    const readCopy = copyRead ? await truckingTermsOf(customerId) : null;
    const row = await customerRepository.updateLocked(customerId, companyId, async (customer) => {
      if (!isSupplier(customer.roles)) throw APIError.invalidArgument("Only a supplier has supplier terms: give the company a role other than Direct Account first");
      // Checked under the lock: the editor started from the company as it is stored now (the stamp every edit of it moves; the totals of its shipments, written as they are saved, do not).
      if (readAt !== null && customer.updatedAt.getTime() !== readAt) throw APIError.aborted(TERMS_CONFLICT);
      const haulier = customer.roles.includes("haulier");
      const sent = haulier ? haulierTerms(terms) : null;
      // Re-checked under the lock: saved meanwhile, it no longer starts from Trucking's copy; made a haulier
      // with nothing saved meanwhile, Trucking's copy was not read for it - the save is tried again.
      const firstSave = haulier && unsetHere(customer);
      if (firstSave && !copyRead) throw APIError.aborted("This supplier was changed while it was saved: reload it and save again");
      const truckingCopy = firstSave ? readCopy : null;
      // An editor that started from empty terms while Trucking held some (it could not be read then) would
      // wipe Trucking's VAT and bank details with this save.
      if (truckingCopy && !input.fromTrucking) {
        throw APIError.failedPrecondition("Trucking holds this haulier's terms, which the page did not show when it was opened: reload it and edit them from there");
      }
      const before = truckingCopy ? truckingCopy.bankAccounts : customer.supplierBankAccounts;
      // An added account starts Trucking's 30-day hold on its exact-match invoices, and is kept only with how and by
      // whom it was confirmed; removing one changes nothing a payment could go to.
      const bankChange: BankChange | null = bankAccountAdded(before, terms.bankAccounts)
        ? { at: new Date(), byUserId: actor.userID || null, by, ...bankConfirmation(input) }
        : null;
      // With the row locked, on purpose: Trucking gets the saves in the order they are stored (see above).
      if (sent) {
        await trucking._internalHaulierTermsSet({ customerId, terms: sent, bankAccountsChange: sentChange(bankChange), byName: by });
      }
      return {
        ...(truckingCopy ? fromTruckingValues(truckingCopy) : {}),
        supplierPaymentDays: terms.paymentDays,
        supplierCurrency: terms.currency,
        supplierVatUnreliable: terms.vatUnreliable,
        supplierBankAccountPublished: terms.bankAccountPublished,
        supplierVatCheckedAt: terms.vatCheckedAt,
        supplierBankAccounts: terms.bankAccounts,
        ...stampValues(bankChange),
      };
    });
    if (!row) throw APIError.notFound("Customer not found");
    return toCustomerItem(row);
  }

  /**
   * The VAT register read automatically (Owl Council 3, D14 (b)): for each of these suppliers with a Czech DIČ,
   * whether it is an unreliable VAT payer and the accounts it has published, written as a save of its terms
   * would be - stored here, and a haulier's copied to Trucking - with today as the day of the check. An account
   * the register lists that was not here is added with "published in the VAT register" as its confirmation (so
   * Trucking's 30-day hold on exact-match invoices still applies). A haulier whose terms were never saved here
   * is left as it is (Trucking holds them: a manager saves them here first). Throws unavailable when the
   * register cannot be read.
   */
  async checkRegister(companyId: string, customerIds: string[], by: { userId: string | null; name: string }, read = readVatRegister): Promise<VatRegisterCheck[]> {
    const ids = [...new Set(customerIds.filter(isUuid))];
    const rows = (await Promise.all(ids.map((id) => customerRepository.getByIdForCompany(id, companyId)))).filter((r): r is CustomerRecord => !!r && isSupplier(r.roles));
    const out: VatRegisterCheck[] = [];
    const asked = rows.filter((r) => registerDigits(r.dic ?? ""));
    for (const r of rows.filter((x) => !registerDigits(x.dic ?? ""))) out.push({ customerId: r.id, dic: r.dic ?? "", result: "no_czech_dic", accounts: [], checkedOn: null });
    if (!asked.length) return out;
    let entries: VatRegisterEntry[];
    try {
      entries = await read(asked.map((r) => r.dic!));
    } catch (err) {
      log.warn(err, "customers: the VAT register could not be read");
      throw APIError.unavailable("The Czech VAT register could not be read just now: try again in a moment, or check it by hand");
    }
    const today = businessDay(new Date());
    for (const r of asked) {
      const digits = registerDigits(r.dic!)!;
      const entry = entries.find((e) => registerDigits(e.dic) === digits);
      if (!entry) {
        // Not named in the answer (or named with a status the register does not document): nothing is written, so no
        // day of a check is reported - the button said "checked" for it (Review 4, minor 1).
        out.push({ customerId: r.id, dic: r.dic!, result: "not_found", accounts: [], checkedOn: null });
        continue;
      }
      if (r.roles.includes("haulier") && unsetHere(r)) {
        out.push({ customerId: r.id, dic: r.dic!, result: "terms_not_set", accounts: entry.accounts, checkedOn: null });
        continue;
      }
      const accounts = [...new Set(entry.accounts.map((a) => normaliseBankAccount(a)).filter((a): a is string => !!a))];
      const row = await customerRepository.updateLocked(r.id, companyId, async (customer) => {
        const cur = termsOfRow(customer);
        const terms: CleanTerms = {
          ...cur,
          vatUnreliable: entry.status === "unreliable",
          bankAccountPublished: accounts.length > 0,
          vatCheckedAt: today,
          // Not found in the register (not a VAT payer): what was kept here stays; else the register's accounts.
          bankAccounts: entry.status === "not_found" ? cur.bankAccounts : accounts,
        };
        // An account the register added is the register's change, nobody's (Test Council S7-07): stamped as the manager who
        // happened to press "Check" or approve an invoice, that manager was then refused as "who last changed the
        // haulier's bank accounts" and could approve none of its invoices.
        const bankChange: BankChange | null = bankAccountAdded(cur.bankAccounts, terms.bankAccounts)
          ? { at: new Date(), byUserId: null, by: REGISTER_CONFIRMED_BY, how: REGISTER_CONFIRMATION, confirmedBy: REGISTER_CONFIRMED_BY }
          : null;
        if (customer.roles.includes("haulier") && cur.paymentDays !== null && cur.currency) {
          await trucking._internalHaulierTermsSet({ customerId: r.id, terms: haulierTerms(terms), bankAccountsChange: sentChange(bankChange), byName: by.name });
        }
        return {
          supplierVatUnreliable: terms.vatUnreliable,
          supplierBankAccountPublished: terms.bankAccountPublished,
          supplierVatCheckedAt: terms.vatCheckedAt,
          supplierBankAccounts: terms.bankAccounts,
          ...stampValues(bankChange),
        };
      });
      out.push({ customerId: r.id, dic: r.dic!, result: row ? entry.status : "not_found", accounts, checkedOn: row ? today : null });
    }
    return out;
  }

  /**
   * A haulier's terms as its page shows them: while none were saved here, Trucking's copy (fromTrucking),
   * so the page and its editor start from the real values, not from empty ones (K1). Trucking out of reach
   * leaves them as stored here, said so (truckingUnavailable): an edit from those could wipe Trucking's.
   */
  async shown(customer: CustomerItem): Promise<ShownTerms> {
    const here = { terms: customer.supplierTerms, fromTrucking: false, truckingUnavailable: false };
    if (!customer.roles.includes("haulier") || !nothingSet(customer.supplierTerms)) return here;
    try {
      const h = await truckingTermsOf(customer.id);
      if (!h) return here;
      return {
        fromTrucking: true,
        truckingUnavailable: false,
        terms: {
          paymentDays: h.paymentDays,
          currency: h.currency,
          vatUnreliable: h.vatUnreliable,
          bankAccountPublished: h.bankAccountPublished,
          vatCheckedAt: h.vatCheckedAt ?? "",
          bankAccounts: h.bankAccounts,
          bankAccountsChangedAt: h.bankAccountsChange?.at ?? null,
          bankAccountsChangedBy: h.bankAccountsChange?.by ?? "",
          bankAccountsConfirmation: h.bankAccountsChange?.how ?? "",
          bankAccountsConfirmedBy: h.bankAccountsChange?.confirmedBy ?? "",
        },
      };
    } catch (err) {
      log.warn(err, "Trucking's copy of a haulier's terms could not be read; the page shows the Customer Database's", { customerId: customer.id });
      return { ...here, truckingUnavailable: true };
    }
  }

  /**
   * When a change of roles makes a supplier whose terms are set here a haulier, Trucking gets them before
   * the roles are stored (K3), every account on Trucking's 30-day hold (none of them was checked there);
   * terms set here but not enough for a haulier refuse the change. Gives the values to store with the roles:
   * the hold's stamp. Nothing to do otherwise. Called with the company's row locked (customerService.update),
   * so it runs one after the other with a save of the terms - which is why the call to Trucking is made
   * under that lock (see the class comment). Who changes the roles (`actor.by`, their e-mail) is read
   * before the lock, by the caller.
   */
  async beforeRolesChange(current: CustomerRecord, roles: CustomerRole[], actor: { userId: string; by: string }): Promise<Partial<NewCustomerRecord>> {
    if (current.roles.includes("haulier") || !roles.includes("haulier") || unsetHere(current)) return {};
    let sent;
    try {
      sent = haulierTerms(termsOfRow(current));
    } catch (err) {
      if (err instanceof APIError) throw APIError.invalidArgument(`${err.message}. Set them in Finance → Terms and checks first, then add the Haulier role`);
      throw err;
    }
    const { by } = actor;
    // Every account starts Trucking's hold now; how the last one added was confirmed is carried as recorded here.
    const bankChange: BankChange | null = current.supplierBankAccounts.length
      ? { at: new Date(), byUserId: actor.userId || null, by, how: current.supplierBankAccountsConfirmation, confirmedBy: current.supplierBankAccountsConfirmedBy }
      : null;
    await trucking._internalHaulierTermsSet({ customerId: current.id, terms: sent, bankAccountsChange: sentChange(bankChange), byName: by });
    return stampValues(bankChange);
  }

  /**
   * The one-off copy of what Trucking holds for each haulier of `companyId` onto its company here (E2), run by
   * a superadmin for that company (superadmins belong to the platform company, not to it). Only onto a live haulier whose terms were never set here, checked
   * with its row locked, so it can be run again and never overwrites a save made here, even one made meanwhile.
   */
  async copyFromTrucking(companyId: string): Promise<{ copied: number; skipped: number }> {
    if (!isUuid(companyId)) throw APIError.invalidArgument("companyId must be the id of a company");
    const { hauliers } = await trucking._internalHaulierTermsList({ companyId });
    let copied = 0;
    for (const h of hauliers) {
      let copy = false;
      await customerRepository.updateLocked(h.customerId, companyId, async (customer) => {
        copy = customer.roles.includes("haulier") && unsetHere(customer);
        return copy ? fromTruckingValues(h) : null;
      });
      if (copy) copied += 1;
    }
    return { copied, skipped: hauliers.length - copied };
  }
}

export const supplierTermsService = new SupplierTermsService();
