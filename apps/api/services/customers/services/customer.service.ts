import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { auth, invoicing, quotes, shipments, trucking } from "~encore/clients";
import { customerRepository } from "../repositories/customer.repository";
import { customerInvoiceRepository } from "../repositories/customerInvoice.repository";
import type { CustomerListFilters } from "../repositories/customer.repository";
import type { CustomerRecord, NewCustomerRecord } from "../schemas/customer.schema";
import type {
  CustomerDetail,
  CustomerItem,
  CustomerLabel,
  CustomerLanguage,
  CustomerOwnerFilter,
  CustomerPipelineItem,
  CustomerRatingFilter,
  CustomerRole,
  CustomerRollups,
  CustomerStatus,
  CustomerViewCounts,
  DeletedCustomerItem,
  NewCustomerContact,
  RoleCompanyItem,
  RiskLevelOverride,
  SearchCustomersResponse,
} from "../interfaces/interfaces";
import { isCustomerLanguage, isSupplier, SUPPLIER_ROLES } from "../interfaces/interfaces";
import type { NewContactRecord } from "../schemas/contact.schema";
import { iso } from "../../../lib/db/serialize";
import { canManageSales, canManageSupplierTerms, canRateSupplier, isSalesDepartment } from "../../../lib/salesPolicy";
import { formerNamesAfter, screeningLapses } from "../../../lib/screening";
import { constraintOf, isUniqueViolation } from "../../../lib/db/errors";
import { isUuid } from "../../../lib/uuid";
import { AGENT_ROLE } from "../../../lib/agentRole";
import { WAREHOUSE_ROLE } from "../../../lib/warehouseRole";
import { isSalesReference } from "../../../lib/salesReference";
import { storedEmail } from "../../../lib/personPick";
import { companyUserWithDepartment, userEmailOf } from "../../../lib/companyUsers";
import { dateInput } from "../lib/dates";
import { toCustomerItem } from "../lib/mappers";
import { companyOfLogoToken } from "../lib/logoUrl";
import { aresService } from "./ares.service";
import { contactNames } from "./contact.service";
import { assertContactPhone } from "../../../lib/phone";
import { deliverCustomerEvents } from "./customerEvents.service";
import { seatText } from "../lib/seat";
import { CUSTOMER_ICO_UNIQUE, deletedTwinRefusal, registerCountry } from "../lib/registerNumber";
import { changedMeanwhile, sameMoney, sameSet } from "../lib/changedMeanwhile";
import { customerDeleteRefusal, type CustomerUses } from "../lib/customerInUse";
import { billingCurrencies } from "../lib/billingCurrencies";
import { supplierTermsService } from "./supplierTerms.service";
import { customerUnsent } from "./customerSendAgain.service";

/**
 * The currencies a customer is billed in: those the Customer Database offers (the web's CURRENCIES,
 * apps/web/src/lib/enums.ts; keep the two in step). Any three letters were taken, so "XYZ" became a
 * customer's currency and its invoices in EUR were left out of what it owes and of the credit check (CDB#23).
 */
export const CUSTOMER_CURRENCIES: readonly string[] = ["CZK", "USD", "EUR", "GBP", "CHF", "CNY", "JPY"];

/**
 * Refuses a currency the app does not offer among those being set. One the customer already has is
 * kept, so an older record with another currency can still be saved without changing it.
 */
export function assertCustomerCurrencies(next: { currency: string; secondaryCurrencies: string[] }, current: { currency: string; secondaryCurrencies: string[] }): void {
  const had = new Set([current.currency, ...current.secondaryCurrencies].map((c) => c.trim().toUpperCase()));
  const unknown = [next.currency, ...next.secondaryCurrencies].find((c) => !CUSTOMER_CURRENCIES.includes(c) && !had.has(c));
  if (unknown) throw APIError.invalidArgument(`"${unknown}" is not a currency the app bills in (${CUSTOMER_CURRENCIES.join(", ")})`);
}

/** A company outside the Czech Republic, typed in by hand: there is no registry to read it from. */
export interface ManualCustomerInput {
  /** ISO 3166-1 alpha-2, not CZ. */
  country: string;
  companyName: string;
  registrationNumber?: string;
  vatId?: string;
  street: string;
  city: string;
  postalCode: string;
  contact: NewCustomerContact;
  /** ["customer"] when left out (a foreign haulier is added here too). */
  roles?: CustomerRole[];
  /** Add customer's Sales owner: a user's id, null for nobody; left out, creatorAsOwner decides (mock council R12). */
  salesOwnerUserId?: string | null;
}

// The first contact of a new customer: its main one. Somebody must be reachable, so an email or a phone is needed.
export function firstContact(contact: NewCustomerContact): Omit<NewContactRecord, "companyId" | "customerId"> {
  const names = contactNames(contact.firstName, contact.lastName);
  const email = (contact.email ?? "").trim();
  const phone = (contact.phone ?? "").trim();
  if (!email && !phone) throw APIError.invalidArgument("The contact person needs an email or a phone number");
  assertContactPhone(phone);
  return { ...names, email, phone, role: contact.role ?? "Logistics Manager", isMain: true };
}

/** What a user may change on a customer (the rollups belong to the shipments service). */
export interface CustomerPatch {
  companyName?: string;
  dic?: string;
  status?: CustomerStatus;
  salesOwnerUserId?: string | null;
  currency?: string;
  secondaryCurrencies?: string[];
  label?: CustomerLabel;
  creditLimit?: number;
  paymentTerms?: string;
  freightPaymentTerms?: string;
  dutyPaymentTerms?: string;
  language?: CustomerLanguage;
  companyWebsite?: string;
  nace?: string;
  roles?: CustomerRole[];
  registrationDate?: string;
  industry?: string;
  typicalCargo?: string;
  stability?: string;
  riskLevel?: RiskLevelOverride;
}

/** What the page showed of the fields being saved, so a save over a colleague's change is refused; absent: not checked. */
export interface ExpectedCustomer {
  roles?: CustomerRole[];
  creditLimit?: number;
}

// Must match the "PREPAYMENT" option of the web app's payment-terms selects (customers/_lib/constants.ts).
const NEW_CUSTOMER_PAYMENT_TERMS = "PREPAYMENT";

// A company always has at least one role; each one is kept once, in the order sent.
const requireRoles = (roles: CustomerRole[]): CustomerRole[] => {
  const unique = [...new Set(roles)];
  if (unique.length === 0) throw APIError.invalidArgument("A company needs at least one role");
  return unique;
};

/**
 * A new company with a supplier role (any role but Customer: haulier, rail operator, first / last mile haulier,
 * shipping line, co-loader, agent, handling agent) is a manager's decision, as changing the roles later is.
 */
export function assertMayGiveRoles(actorRole: string, roles: CustomerRole[] | undefined, forApproval = false): void {
  if (forApproval) {
    if (!roles || !isSupplier(roles)) throw APIError.invalidArgument("A new supplier needs a supplier role");
    // Added from a quote it is a supplier only: a customer (one the quote customer picker offers) is added
    // in the Customer Database, where giving it supplier roles too is a manager's decision.
    if (roles.includes("customer")) throw APIError.invalidArgument("A supplier added from a quote can't be a Direct Account too: add that company in the Customer Database");
    return;
  }
  if (roles && isSupplier(roles) && !canManageSales(actorRole)) {
    throw APIError.permissionDenied("Only a manager can add a supplier (a company with a role other than Direct Account)");
  }
}

/** A supplier added from a quote's Pricing: who adds it and from which quote. */
export interface NewSupplierRequest {
  userId: string;
  quoteNumber: string;
  /** Registered through a link instead: who created it, by e-mail as a person is recorded. The company itself filled it in. */
  viaLink?: { requestedBy: string };
}

/**
 * The request a create carries when it adds a supplier from a quote; none without a quote. The quote is
 * named by its Sales Reference (QCZ…): the managers' list and the bell lead to it.
 */
export function supplierRequestOf(userId: string, fromQuote: string | undefined): NewSupplierRequest | undefined {
  const quoteNumber = fromQuote?.trim() ?? "";
  if (!quoteNumber) return undefined;
  if (!isSalesReference(quoteNumber)) throw APIError.invalidArgument("A new supplier is added from a quote: fromQuote is its Sales Reference (QCZ…)");
  return { userId, quoteNumber };
}

/**
 * The approval columns of a new company. A supplier a user who is no manager adds from a quote waits
 * for a manager (Sales → Managers → Company approval); a manager's own is approved at once, as adding a
 * supplier is already a manager's right. Anything else needs no approval.
 */
async function approvalOf(actorRole: string, request: NewSupplierRequest | undefined, roles: readonly CustomerRole[]): Promise<Partial<NewCustomerRecord>> {
  if (request?.viaLink) {
    // A customer that registered through a colleague's link has that colleague as its sales owner until
    // someone else is picked, so it is in their "My customers" from the start (User Council E13).
    const owner = roles.includes("customer") ? { salesOwner: request.viaLink.requestedBy, salesOwnerUserId: request.userId } : {};
    return { approvalStatus: "pending", approvalRequestedBy: request.viaLink.requestedBy, approvalRequestedByUserId: request.userId, approvalRequestedAt: new Date(), ...owner };
  }
  if (!request || canManageSales(actorRole)) return {};
  const quoteNumber = request.quoteNumber.trim();
  if (!quoteNumber) throw APIError.invalidArgument("A new supplier names the quote it is added from");
  const { users } = await auth.userLookup({ ids: [request.userId], selfInOwnCompany: true });
  const user = users.find((u) => u.id === request.userId);
  return {
    approvalStatus: "pending",
    approvalRequestedBy: user ? storedEmail(user.email) : "",
    approvalRequestedByUserId: request.userId,
    approvalRequestedAt: new Date(),
    approvalQuoteNumber: quoteNumber,
  };
}

const today = () => new Date().toISOString().slice(0, 10);

const NOT_DECLINED = "This supplier is no longer declined: another manager took the decline back, or it was restored";

/**
 * A deleted customer back with what was deleted together with it (a restore, or a decline taken back).
 * Refused while a live customer has the same registration number. Null when it is not deleted (as asked)
 * any more: somebody brought it back in this very moment.
 */
async function bringBack(id: string, deleted: CustomerRecord, companyId: string, as: "restore" | "undoDecline"): Promise<CustomerRecord | null> {
  const clash = deleted.ico ? await customerRepository.findByIco(deleted.ico, deleted.country, companyId) : null;
  if (clash) {
    throw APIError.alreadyExists(
      `${clash.companyName} already has the registration number ${deleted.ico}, so ${deleted.companyName} can't be restored`,
    );
  }
  try {
    return await customerRepository.restoreWithChildren(id, companyId, as);
  } catch (err) {
    // Its addresses would come back with two Billing ones (one billing address per customer).
    if (isUniqueViolation(err) && constraintOf(err) === "customer_address_one_billing") {
      throw APIError.failedPrecondition(`${deleted.companyName} can't be restored: two of its addresses are its billing address`);
    }
    // Another customer with the same registration number was added in the meantime.
    if (isUniqueViolation(err) && constraintOf(err) === CUSTOMER_ICO_UNIQUE) {
      throw APIError.alreadyExists("A customer with this registration number already exists");
    }
    // Another one-per-customer rule its addresses or sites would break (one seat, one billing address, …).
    if (isUniqueViolation(err)) throw APIError.alreadyExists(`${deleted.companyName} can't be restored: its addresses clash (${constraintOf(err) ?? "a unique rule"})`);
    throw err;
  }
}

// Only the fields actually sent are written.
function definedOnly<T extends object>(patch: T): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(patch) as (keyof T)[]) {
    if (patch[key] !== undefined) out[key] = patch[key];
  }
  return out;
}

/**
 * Commercial fields of the whole company's relationship with a customer: who owns it, its
 * credit, label, payment terms and the risk set by hand. Only a manager (or above) may change
 * them; any user may edit the rest of the record.
 */
const MANAGER_FIELDS = [
  // The name shipments, quotes, follow-ups and invoices copy: a rename reaches all of them.
  "companyName",
  "salesOwnerUserId",
  "label",
  "creditLimit",
  "currency",
  "secondaryCurrencies",
  "paymentTerms",
  "freightPaymentTerms",
  "dutyPaymentTerms",
  // The language reminders and statements are written in: set with the payment terms.
  "language",
  "industry",
  "typicalCargo",
  "stability",
  "riskLevel",
  // A supplier role puts the company into Trucking and its payables (haulier) or under Tariffs (the others).
  "roles",
] as const satisfies readonly (keyof CustomerPatch)[];

export const SUPPLIER_VAT_NUMBER_MANAGERS = "Only a manager can change the VAT number (DIČ) of a supplier";
const sameVatNumber = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").replace(/\s+/g, "").toUpperCase() === (b ?? "").replace(/\s+/g, "").toUpperCase();

/** The manager-only fields a patch writes; empty when a plain user may make it. */
export function managerFieldsIn(patch: CustomerPatch): string[] {
  return MANAGER_FIELDS.filter((key) => patch[key] !== undefined);
}

type SalesOwnerColumns = Pick<NewCustomerRecord, "salesOwner" | "salesOwnerUserId">;

// The owner columns of a user of the caller's company, not deleted (auth looks it up by id); null when there is none.
async function userAsOwner(userId: string): Promise<SalesOwnerColumns | null> {
  const { users } = await auth.userLookup({ ids: [userId] });
  const user = users.find((u) => u.id === userId);
  return user ? { salesOwner: storedEmail(user.email), salesOwnerUserId: user.id } : null;
}

// The owner columns for a picked user (its id and e-mail - a person is recorded by e-mail), or for nobody.
async function salesOwnerOf(userId: string | null): Promise<SalesOwnerColumns> {
  if (userId === null) return { salesOwner: "", salesOwnerUserId: null };
  if (!isUuid(userId)) throw APIError.invalidArgument("salesOwnerUserId must be the id of a user");
  const { users } = await auth.userLookup({ ids: [userId] });
  const user = users.find((u) => u.id === userId);
  if (!user || user.role === AGENT_ROLE) throw APIError.invalidArgument("salesOwnerUserId must be a user of the company");
  // As a quote's owner and a follow-up task's assignee: a warehouse account never sees Sales.
  if (user.role === WAREHOUSE_ROLE) {
    throw APIError.invalidArgument(`${user.name || user.email} has a warehouse account, which works in the warehouse only - pick another user of the company`);
  }
  return { salesOwner: storedEmail(user.email), salesOwnerUserId: user.id };
}

export { isSalesDepartment };

// The roles that own a customer they add, whatever their department (mock council R12).
const OWNING_ROLES = ["manager", "admin", "superadmin"];

// Whether the user sits in a Sales department (Settings → Users).
async function inSalesDepartment(userId: string): Promise<boolean> {
  return isSalesDepartment((await companyUserWithDepartment(userId))?.department);
}

/**
 * A customer added in the Customer Database has whoever added it as its sales owner until someone else
 * is picked, so it is in their "My customers" from the start (User Council S16) - but only when they
 * are in Sales or a manager: an operator or a billing clerk who adds a consignee for a job is nobody's
 * sales owner, so such a customer has none (mock council R12, the rule Add customer prefills its Sales
 * owner by). Only a customer (a supplier has no sales owner) and only a real user of the company; a
 * company registered through a link keeps the link's rule (approvalOf). Nobody, never a refusal, when
 * the user or their department can't be found or read.
 */
async function creatorAsOwner(
  creatorUserId: string | undefined,
  creatorRole: string,
  roles: readonly CustomerRole[],
  request: NewSupplierRequest | undefined,
): Promise<Partial<SalesOwnerColumns>> {
  if (!creatorUserId || !isUuid(creatorUserId) || request?.viaLink || !roles.includes("customer")) return {};
  try {
    if (!OWNING_ROLES.includes(creatorRole) && !(await inSalesDepartment(creatorUserId))) return {};
    return (await userAsOwner(creatorUserId)) ?? {};
  } catch (err) {
    log.warn("the new customer's creator not read: no sales owner set", { userId: creatorUserId, err: String(err) });
    return {};
  }
}

/** Why a user who is no manager can't give a new customer this sales owner. */
export const OWNER_NOT_YOURS = "Only a manager can make someone else the sales owner: pick yourself or nobody";

/**
 * The sales owner of a new customer: the one picked in Add customer's Sales owner field - a user of
 * the company, or nobody with null; an id that is no user is refused, as on the customer's page - else
 * the creator by creatorAsOwner's rule (mock council R12). A supplier has none whatever was picked,
 * and a company registered through a link keeps the link's rule. Who owns a customer is a manager's
 * field (MANAGER_FIELDS): a user who is no manager picks only themself or nobody, a manager anyone
 * (system-21 mock council review); the web's picker offers the same.
 */
async function ownerOfNew(
  picked: string | null | undefined,
  creatorUserId: string | undefined,
  creatorRole: string,
  roles: readonly CustomerRole[],
  request: NewSupplierRequest | undefined,
): Promise<Partial<SalesOwnerColumns>> {
  if (picked === undefined || request?.viaLink || !roles.includes("customer")) return creatorAsOwner(creatorUserId, creatorRole, roles, request);
  if (picked !== null && !canManageSales(creatorRole) && picked !== creatorUserId) throw APIError.permissionDenied(OWNER_NOT_YOURS);
  return salesOwnerOf(picked);
}

/**
 * Refuses a company the customer database already has in this country's register: a live one, or a
 * deleted one - that is restored, not added a second time (a second row would keep it from ever
 * being restored).
 */
async function assertNotInDatabase(companyId: string, number: string, country: string, what: string, viaLink: boolean): Promise<void> {
  if (await customerRepository.findByIco(number, country, companyId)) {
    throw APIError.alreadyExists(`A customer with this ${what} already exists`);
  }
  const deleted = await customerRepository.findDeletedByIco(number, country, companyId);
  if (deleted) throw APIError.alreadyExists(deletedTwinRefusal(deleted, viaLink));
}

/**
 * What still names the customer, counted by the services that own it. Any of them not answering refuses the
 * delete (or the decline, which deletes too): a customer is never deleted on a guess.
 */
async function usesOf(customer: CustomerRecord, action: "deleted" | "declined"): Promise<CustomerUses> {
  const counts = Promise.all([
    shipments._internalCustomerShipmentCount({ customerId: customer.id }),
    quotes._internalCustomerOpenQuoteCount({ customerId: customer.id }),
    invoicing._internalCustomerUnpaidCount({ customerId: customer.id }),
    invoicing._internalSupplierOpenInvoiceCount({ customerId: customer.id }),
  ]).catch((err: unknown) => {
    log.warn(err, `a customer's shipments, open quotes and unpaid invoices could not be counted; it is not ${action}`, { customerId: customer.id });
    throw APIError.unavailable(`Could not check whether ${customer.companyName} still has shipments, open quotes or unpaid invoices, so it was not ${action}: try again in a moment`);
  });
  // Its trips, partner deliveries, haulier invoices and work not invoiced yet in Trucking (mock test TRC-1496): asked of every company, as one
  // whose haulier role was taken away may still have them. All 0 when Trucking has nothing of it.
  const road = trucking._internalHaulierOpenWork({ customerId: customer.id }).catch((err: unknown) => {
    log.warn(err, `a company's open trips and haulier invoices in Trucking could not be counted; it is not ${action}`, { customerId: customer.id });
    throw APIError.unavailable(`Could not check whether ${customer.companyName} still has open trips or haulier invoices in Trucking, so it was not ${action}: try again in a moment`);
  });
  // A handling agent's people sign in to the agent portal for it: they would go on booking for a company that is no more.
  const accounts = auth._internalAgentAccountCount({ customerId: customer.id }).catch((err: unknown) => {
    log.warn(err, `a company's agent accounts could not be counted; it is not ${action}`, { customerId: customer.id });
    throw APIError.unavailable(`Could not check whether ${customer.companyName} still has agent accounts, so it was not ${action}: try again in a moment`);
  });
  const [[held, open, unpaid, payable], work, agentAccounts] = await Promise.all([counts, road, accounts]);
  // After Invoicing answered: counting there marks the entries of invoices it issued as its own, so none is counted twice.
  const typedDebts = await customerInvoiceRepository.typedOwedCount(customer.companyId, customer.id);
  return {
    shipments: held.count,
    asParty: held.asParty,
    onMasterJobs: held.onMasterJobs,
    asAgent: { ...held.asAgent, accounts: agentAccounts.count },
    openQuotes: open.count,
    unpaidInvoices: unpaid.count,
    typedDebts,
    supplierInvoices: payable.count,
    truckingTrips: work.openTrips + work.openLegs,
    haulierInvoices: work.unpaidInvoices,
    haulierNotInvoiced: work.notInvoiced,
  };
}

/**
 * The insert of a new customer. The IČO check before it gives the friendly answer; two creates
 * racing past it are stopped by the unique index, and the loser gets the same answer, not a 500.
 */
async function insertUnique<T>(insert: () => Promise<T>, what: string): Promise<T> {
  try {
    return await insert();
  } catch (err) {
    if (isUniqueViolation(err)) throw APIError.alreadyExists(`A customer with this ${what} already exists`);
    throw err;
  }
}

class CustomerService {
  /**
   * The main search (the top bar): the newest live companies these words find by their own fields
   * or through a contact, and how many in all. A company found only through a contact names the
   * first contact that matched.
   */
  async searchMain(companyId: string, search: string, limit: number): Promise<SearchCustomersResponse> {
    const { rows, total } = await customerRepository.searchMain(companyId, search, limit);
    const throughContact = rows.filter((r) => !r.ownMatch).map((r) => r.id);
    const contacts = await customerRepository.firstMatchingContacts(companyId, throughContact, search);
    return {
      items: rows.map((r) => ({
        id: r.id,
        companyName: r.companyName,
        ico: r.ico,
        city: r.city,
        country: r.country,
        roles: r.roles,
        matchedContact: r.ownMatch ? null : (contacts.get(r.id) ?? null),
      })),
      total,
    };
  }

  /**
   * The list as a user asks for it: their own companies for "mine", the supplier types and the rating filter
   * as the repository takes them. Filtered here, on the server, so they cover every company and not only the
   * newest 2000 the list holds.
   */
  async listFor(
    companyId: string,
    userId: string,
    req: Omit<CustomerListFilters, "salesOwner" | "anyRole" | "rating" | "limit"> & { owner?: CustomerOwnerFilter; types?: string; rating?: CustomerRatingFilter },
  ): Promise<{ data: CustomerItem[]; total: number }> {
    const { owner, types, rating, ...filters } = req;
    const anyRole = (types ?? "").split(",").map((t) => t.trim()).filter(Boolean);
    const unknown = anyRole.find((t) => !SUPPLIER_ROLES.includes(t as CustomerRole));
    if (unknown) throw APIError.invalidArgument(`"${unknown}" is not a supplier type`);
    return this.list(companyId, {
      ...filters,
      ...(owner ? { salesOwner: owner === "none" ? "none" : userId } : {}),
      ...(anyRole.length ? { anyRole: anyRole as CustomerRole[] } : {}),
      ...(rating ? { rating: rating === "none" ? "unrated" : rating === "low" ? { max: 2 } : { min: Number(rating) } } : {}),
    });
  }

  /** The newest matching customers (at most 2000) and how many match in all. */
  async list(companyId: string, filters: CustomerListFilters = {}): Promise<{ data: CustomerItem[]; total: number }> {
    const { rows, total } = await customerRepository.listFiltered(companyId, filters);
    return { data: rows.map((row) => ({ ...toCustomerItem(row), lastContactAt: row.lastContactAt ? iso(row.lastContactAt) : null })), total };
  }

  async get(id: string, companyId: string): Promise<CustomerItem> {
    const row = await customerRepository.getItemForCompany(id, companyId);
    if (!row) throw APIError.notFound("Customer not found");
    return toCustomerItem(row);
  }

  /**
   * A company as its page reads it: a haulier's terms as they are shown (Trucking's copy while none were saved
   * here), what the signed-in user (`role`) may do with it, and for a manager the changes not passed on.
   */
  async detail(id: string, companyId: string, role: string): Promise<CustomerDetail> {
    const customer = await this.get(id, companyId);
    const supplier = isSupplier(customer.roles);
    const [{ terms, fromTrucking, truckingUnavailable }, unsent] = await Promise.all([supplierTermsService.shown(customer), customerUnsent(companyId, id, role)]);
    return {
      customer: { ...customer, supplierTerms: terms },
      canRateSupplier: canRateSupplier(role) && supplier,
      canEditSupplierTerms: canManageSupplierTerms(role) && supplier,
      canClearScreening: canManageSales(role),
      supplierTermsFromTrucking: fromTrucking,
      supplierTermsUnavailable: truckingUnavailable,
      unsent,
    };
  }

  /** How many live companies each view of the list holds: customers, suppliers (any other role), all. */
  async viewCounts(companyId: string): Promise<CustomerViewCounts> {
    return customerRepository.viewCounts(companyId);
  }

  /** The live customer of this company (for writes under it); notFound otherwise. */
  async requireLive(id: string, companyId: string): Promise<CustomerRecord> {
    const customer = await customerRepository.getByIdForCompany(id, companyId);
    if (!customer) throw APIError.notFound("Customer not found");
    return customer;
  }

  // The company's customers as the sales pipeline needs them: every live one, a few fields each.
  async pipelineList(companyId: string): Promise<CustomerPipelineItem[]> {
    const customers = await customerRepository.pipelineList(companyId);
    return customers.map((customer) => ({ ...customer, createdAt: iso(customer.createdAt) }));
  }

  // The company's companies with a role: the hauliers for the trucking service, the rail operators, first / last
  // mile hauliers and shipping lines for the tariffs service. Only `ids` among them when given (none for an empty
  // list). Ids that are not uuids cannot be a customer and are left out before they reach SQL.
  async listWithRole(companyId: string, role: CustomerRole, ids?: string[], declinedToo = false): Promise<RoleCompanyItem[]> {
    if (ids) {
      ids = ids.filter(isUuid);
      if (!ids.length) return [];
    }
    return customerRepository.listWithRole(companyId, role, ids, declinedToo);
  }

  async createFromAres(
    companyId: string,
    actorRole: string,
    ico: string,
    contact: NewCustomerContact,
    roles: CustomerRole[] = ["customer"],
    supplierRequest?: NewSupplierRequest,
    /** The user adding it, who may become its sales owner (creatorAsOwner). */
    creatorUserId?: string,
    /** Add customer's Sales owner: a user's id, null for nobody; left out, creatorAsOwner decides (mock council R12). */
    salesOwnerUserId?: string | null,
  ): Promise<CustomerItem> {
    // The roles of a company registered through a link were given when the link was created.
    if (!supplierRequest?.viaLink) assertMayGiveRoles(actorRole, roles, !!supplierRequest);
    const checkedRoles = requireRoles(roles);
    const mainContact = firstContact(contact);
    // An IČO is a number of the Czech register: refused before ARES is asked when a Czech customer has it,
    // and again for the country ARES gives the company's seat in, which the customer is stored with.
    const viaLink = !!supplierRequest?.viaLink;
    await assertNotInDatabase(companyId, ico, "CZ", "IČO", viaLink);
    const ares = await aresService.lookup(ico);
    if (registerCountry(ares.country) !== "CZ") await assertNotInDatabase(companyId, ares.ico, ares.country, "IČO", viaLink);
    const approval = await approvalOf(actorRole, supplierRequest, checkedRoles);
    const values: Omit<NewCustomerRecord, "companyId"> = {
      ...(await ownerOfNew(salesOwnerUserId, creatorUserId, actorRole, checkedRoles, supplierRequest)),
      ...approval,
      ico: ares.ico,
      dic: ares.dic,
      companyName: ares.companyName,
      legalForm: ares.legalForm,
      registeredAddress: ares.registeredAddress,
      city: ares.city,
      country: ares.country,
      registrationDate: dateInput(ares.registrationDate, "registrationDate") ?? null,
      nace: ares.nace,
      dataSource: "ARES",
      lastRegistryUpdate: today(),
      status: "Prospect",
      label: "TARGET CUSTOMER",
      // A Czech company is written to in Czech (reminders, statements) until a manager sets another language.
      ...(registerCountry(ares.country) === "CZ" ? { language: "cs" as const } : {}),
      // A new customer pays in advance until payment terms are agreed and set on its page.
      paymentTerms: NEW_CUSTOMER_PAYMENT_TERMS,
      freightPaymentTerms: NEW_CUSTOMER_PAYMENT_TERMS,
      dutyPaymentTerms: NEW_CUSTOMER_PAYMENT_TERMS,
      roles: checkedRoles,
    };
    const registered = { types: ["Registered" as const], street: ares.street, city: ares.postalCity || ares.city, postalCode: ares.postalCode, country: ares.country };
    const row = await insertUnique(() => customerRepository.createWithContact(companyId, values, mainContact, registered), "IČO");
    return toCustomerItem(row);
  }

  async createManual(companyId: string, actorRole: string, input: ManualCustomerInput, supplierRequest?: NewSupplierRequest, creatorUserId?: string): Promise<CustomerItem> {
    if (!supplierRequest?.viaLink) assertMayGiveRoles(actorRole, input.roles, !!supplierRequest);
    const mainContact = firstContact(input.contact);
    const checkedRoles = requireRoles(input.roles ?? ["customer"]);
    const country = input.country.trim().toUpperCase();
    const companyName = input.companyName.trim();
    if (!companyName) throw APIError.invalidArgument("The company name can't be empty");
    if (country === "CZ") throw APIError.invalidArgument("A Czech company is added from ARES by its IČO");
    const registrationNumber = (input.registrationNumber ?? "").trim();
    // Unique in its own country's register only: another country's same number is another company.
    if (registrationNumber) await assertNotInDatabase(companyId, registrationNumber, country, "registration number", !!supplierRequest?.viaLink);
    const street = input.street.trim();
    const city = input.city.trim();
    const postalCode = input.postalCode.trim();
    const approval = await approvalOf(actorRole, supplierRequest, checkedRoles);
    const values: Omit<NewCustomerRecord, "companyId"> = {
      ...(await ownerOfNew(input.salesOwnerUserId, creatorUserId, actorRole, checkedRoles, supplierRequest)),
      ...approval,
      // The column holds the IČO of a Czech customer and the registration number of a foreign one.
      ico: registrationNumber,
      dic: (input.vatId ?? "").trim(),
      companyName,
      registeredAddress: seatText(street, postalCode, city),
      city,
      country,
      dataSource: "Manual",
      roles: checkedRoles,
      status: "Prospect",
      label: "TARGET CUSTOMER",
      paymentTerms: NEW_CUSTOMER_PAYMENT_TERMS,
      freightPaymentTerms: NEW_CUSTOMER_PAYMENT_TERMS,
      dutyPaymentTerms: NEW_CUSTOMER_PAYMENT_TERMS,
    };
    const registered = { types: ["Registered" as const], street, city, postalCode, country };
    const row = await insertUnique(() => customerRepository.createWithContact(companyId, values, mainContact, registered), "registration number");
    return toCustomerItem(row);
  }

  /**
   * `options.addRoles`: roles added to those the company has when the row is locked (a manager's approval of a
   * registration of a company already in the database) - a change of roles like any other, a manager's.
   * `options.expected`: the roles and the credit limit as the page showed them; changed meanwhile, a save of them is refused.
   */
  async update(id: string, companyId: string, role: string, patch: CustomerPatch, actorUserId = "", options: { addRoles?: CustomerRole[]; expected?: ExpectedCustomer } = {}): Promise<CustomerItem> {
    const addRoles = options.addRoles ?? [];
    const restricted = managerFieldsIn(patch);
    if (addRoles.length && !restricted.includes("roles")) restricted.push("roles");
    if (restricted.length && !canManageSales(role)) {
      throw APIError.permissionDenied(`Only a manager can change: ${restricted.join(", ")}`);
    }
    const { salesOwnerUserId, registrationDate, ...fields } = patch;
    const values: Partial<NewCustomerRecord> = definedOnly(fields);
    // Other services copy the name as sent in the event: a padded or blank one is refused here.
    if (values.companyName !== undefined) {
      values.companyName = values.companyName.trim();
      if (!values.companyName) throw APIError.invalidArgument("The company name can't be empty");
    }
    if (values.roles) values.roles = requireRoles(values.roles);
    if (values.language !== undefined && !isCustomerLanguage(values.language)) {
      throw APIError.invalidArgument("The language is Czech (cs) or English (en)");
    }
    // A date column: "" clears it, anything but a date is refused.
    const regDate = dateInput(registrationDate, "registrationDate");
    if (regDate !== undefined) values.registrationDate = regDate;
    for (const key of ["industry", "typicalCargo", "stability"] as const) {
      if (values[key] !== undefined) values[key] = values[key]!.trim();
    }
    if (salesOwnerUserId !== undefined) Object.assign(values, await salesOwnerOf(salesOwnerUserId));
    // What depends on the row as it is now is worked out with the row locked, after every check above: a change
    // of roles may write to Trucking first (K3), and it then runs one after the other with a save of the terms.
    // A new name or VAT number too: it is judged against the name and VAT number the last screening was of (Test
    // Council S2-14), under the lock a screening being recorded waits for.
    const expected = options.expected ?? {};
    const fromCurrent =
      (values.creditLimit !== undefined && expected.creditLimit !== undefined) || values.roles !== undefined || addRoles.length > 0 || values.currency !== undefined || values.secondaryCurrencies !== undefined || values.companyName !== undefined || values.dic !== undefined;
    // Who changes the roles, for a supplier made a haulier (its terms go to Trucking with the e-mail): read
    // before the row is locked, so no other service is asked while the lock is held but Trucking itself.
    const makesHaulier = !!values.roles?.includes("haulier") || addRoles.includes("haulier");
    const rolesBy = makesHaulier ? await userEmailOf(actorUserId) : "";
    const row = fromCurrent
      ? await customerRepository.updateLocked(id, companyId, async (current) => {
          const locked = { ...values };
          if (values.roles && expected.roles && !sameSet(expected.roles, current.roles) && !sameSet(values.roles, current.roles)) throw APIError.aborted(changedMeanwhile("the roles"));
          if (values.creditLimit !== undefined && expected.creditLimit !== undefined && ![expected.creditLimit, values.creditLimit].some((limit) => sameMoney(limit, current.creditLimit))) {
            throw APIError.aborted(changedMeanwhile("the credit limit"));
          }
          // A supplier's VAT number decides whether the VAT register's rules apply to what we pay it: cleared or changed, a
          // Czech haulier's invoices were no longer checked against the register (Test Council S7-03). A manager's, like its
          // bank accounts; judged on the row as it is now, under its lock.
          if (locked.dic !== undefined && isSupplier(current.roles) && !sameVatNumber(locked.dic, current.dic) && !canManageSales(role)) {
            throw APIError.permissionDenied(SUPPLIER_VAT_NUMBER_MANAGERS);
          }
          if (addRoles.length) {
            // Each role kept once, the company's own first; unchanged when it has them all.
            const union = requireRoles([...(locked.roles ?? current.roles), ...addRoles]);
            if (locked.roles || union.length > current.roles.length) locked.roles = union;
          }
          if (locked.currency !== undefined || locked.secondaryCurrencies !== undefined) {
            const billing = billingCurrencies(locked.currency ?? current.currency, locked.secondaryCurrencies ?? current.secondaryCurrencies);
            assertCustomerCurrencies(billing, current);
            Object.assign(locked, billing);
          }
          // Renamed, or given another VAT number, after a clear screening (Test Council S2-14): that screening was of
          // the old details, so its result comes off and the company is due to be screened again. Who screened it,
          // when and against which lists stay on the company, and the screening stays in its history.
          if (screeningLapses(current, locked)) locked.screeningResult = "";
          // The name it leaves is kept: a match of the company stays a match of that name.
          const formerNames = locked.companyName === undefined ? undefined : formerNamesAfter(current.formerNames, current.companyName, locked.companyName);
          if (formerNames) locked.formerNames = formerNames;
          // A VAT number taken off is remembered: another one typed in later is judged against it, the same one is not.
          if (locked.dic !== undefined) {
            const screenedDic = locked.dic.trim() ? "" : current.dic.trim() || current.screenedDic;
            if (screenedDic !== current.screenedDic) locked.screenedDic = screenedDic;
          }
          if (locked.roles) {
            const wasCustomer = current.roles.includes("customer");
            const isCustomer = locked.roles.includes("customer");
            // A supplier only that is made a customer starts as a Prospect: its stored status meant "In use" /
            // "Not in use" until now (Council Review 5, K14). A status sent with the change is kept.
            if (!wasCustomer && isCustomer && patch.status === undefined) locked.status = "Prospect";
            // And the other way: a customer stored Inactive (it stopped buying) that is now a supplier only is still
            // in use as one - its Inactive said nothing of its supply - unless a status comes with the change.
            if (wasCustomer && !isCustomer && current.status === "Inactive" && patch.status === undefined) locked.status = "Active";
            // A supplier with terms set here that becomes a haulier: Trucking gets them first (K3), the last step.
            Object.assign(locked, await supplierTermsService.beforeRolesChange(current, locked.roles, { userId: actorUserId, by: rolesBy }));
          }
          return locked;
        }, { announce: true })
      : await customerRepository.updateForCompany(id, companyId, values);
    if (!row) throw APIError.notFound("Customer not found");
    // The services that copy the customer's name and account type (shipments, quotes, follow-ups, trucking) are
    // told by the event the edit owes (customerRepository), published now or by its outbox: every edit is sent.
    await deliverCustomerEvents(id);
    return toCustomerItem(row);
  }

  /**
   * The roles added to those the company has: a manager approving a registration of a company already in
   * the Customer Database, through a link made for these roles. Nothing is written when it has them all.
   */
  async addRoles(id: string, companyId: string, actorRole: string, roles: CustomerRole[], actorUserId: string): Promise<void> {
    const current = await this.requireLive(id, companyId);
    if (roles.every((r) => current.roles.includes(r))) return;
    await this.update(id, companyId, actorRole, {}, actorUserId, { addRoles: roles });
  }

  // Written only by the shipments service, which owns the shipments these are computed from. Not an edit of the
  // company: its updatedAt stays (customerRepository.setRollups).
  async updateRollups(id: string, companyId: string, rollups: CustomerRollups): Promise<void> {
    const values = {
      totalRevenue: rollups.totalRevenue,
      totalProfit: rollups.totalProfit,
      totalShipments: rollups.totalShipments,
      lastActivityDate: dateInput(rollups.lastActivityDate, "lastActivityDate") ?? null,
    };
    if (!(await customerRepository.setRollups(id, companyId, values))) {
      throw APIError.notFound("Customer not found");
    }
  }

  // A won quote makes its customer Active, from Prospect or Inactive alike; a Prospect's first issued invoice makes
  // only a Prospect Active (`onlyProspect`, mock council R11). A customer deleted meanwhile is skipped.
  /** One statement, so a delete or a manual status change in between is never overwritten. */
  async activate(id: string, companyId: string, opts: { onlyProspect?: boolean } = {}): Promise<boolean> {
    return customerRepository.activate(id, companyId, opts);
  }

  // Its contacts go with it, each with its own delete event. Refused while live
  // shipments, master jobs or open quotes name it - they would be left with a deleted company - while it still
  // owes an invoice (Council Outlay 10 D24) or we owe it one (Accounts Payable), and while Trucking has open
  // trips or unpaid invoices of it as a haulier.
  async softDelete(id: string, companyId: string): Promise<void> {
    const customer = await this.requireLive(id, companyId);
    const refusal = customerDeleteRefusal(customer.companyName, await usesOf(customer, "deleted"));
    if (refusal) throw APIError.failedPrecondition(refusal);
    const row = await customerRepository.softDeleteWithChildren(id, companyId);
    if (!row) throw APIError.notFound("Customer not found");
    // Picked by a colleague while it was being deleted: looked at again now that nobody can pick it, and brought back if so.
    try {
      const used = customerDeleteRefusal(customer.companyName, await usesOf(customer, "deleted"));
      if (used) throw APIError.failedPrecondition(used);
    } catch (err) {
      await customerRepository.restoreWithChildren(id, companyId);
      await deliverCustomerEvents(id);
      throw err;
    }
    await deliverCustomerEvents(id);
  }

  /**
   * Refuses the decline of a new company that waits for approval while something holds it: declining deletes it, so
   * what holds a delete holds this too. One that no longer waits is left to the answer itself to refuse.
   */
  async assertMayDecline(id: string, companyId: string): Promise<void> {
    const customer = await customerRepository.getByIdForCompany(id, companyId);
    if (!customer || customer.approvalStatus !== "pending") return;
    const refusal = customerDeleteRefusal(customer.companyName, await usesOf(customer, "declined"), "declined");
    if (refusal) throw APIError.failedPrecondition(refusal);
  }

  /** The company's deleted customers, the most recently deleted first. */
  async listDeleted(companyId: string): Promise<DeletedCustomerItem[]> {
    const rows = await customerRepository.listDeleted(companyId);
    return rows.map((r) => ({ ...r, deletedAt: iso(r.deletedAt) }));
  }

  /**
   * Brings a deleted customer back with the contacts, addresses, notes, documents, invoices and
   * sites deleted together with it. Refused while a live customer has the same registration number.
   */
  async restore(id: string, companyId: string): Promise<CustomerItem> {
    const deleted = await customerRepository.getDeletedForCompany(id, companyId);
    if (!deleted) throw APIError.notFound("Deleted customer not found");
    // A declined new supplier brought back is a company like any other: its decline ends there.
    const row = await bringBack(id, deleted, companyId, "restore");
    if (!row) throw APIError.notFound("Deleted customer not found");
    await deliverCustomerEvents(id);
    return toCustomerItem(row);
  }

  /**
   * A manager takes back the decline of a new supplier: it comes back with what was deleted with it, and
   * waits for a manager again (Sales → Managers → Company approval) - its quote stays held until it is
   * answered. Only a supplier declined so and still deleted; a second try is refused.
   */
  async undoDecline(id: string, companyId: string): Promise<void> {
    const deleted = await customerRepository.getDeletedForCompany(id, companyId);
    if (!deleted || deleted.approvalDecision !== "declined") throw APIError.failedPrecondition(NOT_DECLINED);
    const row = await bringBack(id, deleted, companyId, "undoDecline");
    if (!row) throw APIError.failedPrecondition(NOT_DECLINED);
    await deliverCustomerEvents(id);
  }

  async uploadLogo(id: string, companyId: string, dataUrl: string): Promise<CustomerItem> {
    const match = /^data:(image\/(png|jpeg|jpg|webp|svg\+xml));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) {
      throw APIError.invalidArgument("Logo must be a base64 PNG, JPG, WebP, or SVG data URL");
    }
    const base64 = match[3] ?? "";
    if (Math.floor((base64.length * 3) / 4) > 2 * 1024 * 1024) {
      throw APIError.invalidArgument("Logo must be under 2 MB");
    }
    return this.setLogo(id, companyId, { logoData: dataUrl, logoSource: "upload", logoUpdatedAt: today() });
  }

  /**
   * The logo's bytes for the public image endpoint: only with a valid token for this customer,
   * and only from the company the token names. Null otherwise, or when there is no logo.
   */
  async logoImage(id: string, token: string | null): Promise<{ contentType: string; buffer: Buffer } | null> {
    const companyId = companyOfLogoToken(token, id);
    if (!companyId) return null;
    const match = /^data:(image\/[a-z+]+);base64,(.+)$/.exec((await customerRepository.logoOf(id, companyId)) ?? "");
    return match ? { contentType: match[1]!, buffer: Buffer.from(match[2]!, "base64") } : null;
  }

  async deleteLogo(id: string, companyId: string): Promise<CustomerItem> {
    return this.setLogo(id, companyId, { logoData: "", logoSource: "", logoUpdatedAt: "" });
  }

  private async setLogo(
    id: string,
    companyId: string,
    logo: Pick<NewCustomerRecord, "logoData" | "logoSource" | "logoUpdatedAt">,
  ): Promise<CustomerItem> {
    // Not announced: the services copy the name, which a logo does not change.
    const row = await customerRepository.updateLocked(id, companyId, async () => logo);
    if (!row) throw APIError.notFound("Customer not found");
    return toCustomerItem(row);
  }
}

export const customerService = new CustomerService();
