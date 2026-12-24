import { APIError } from "encore.dev/api";
import { constraintOf, isUniqueViolation } from "../../../lib/db/errors";
import { customerAddressRepository, type LockedAddress } from "../repositories/customerAddress.repository";
import type { NewCustomerAddressRecord } from "../schemas/customerAddress.schema";
import { ADDRESS_TYPES, type AddressItem, type AddressShown, type AddressType } from "../interfaces/interfaces";
import { changedMeanwhile, overwritesChange } from "../lib/changedMeanwhile";
import { toAddressItem } from "../lib/mappers";
import { SITE_RACE, isSiteRace } from "../lib/addressSite";
import { CUSTOMER_ICO_UNIQUE } from "../lib/registerNumber";
import { canManageSales } from "../../../lib/salesPolicy";
import { isSupplier, type CustomerRole } from "../interfaces/interfaces";
import { customerService } from "./customer.service";
import { normaliseCountry } from "../lib/postcode";

export const SUPPLIER_SEAT_COUNTRY_MANAGERS = "Only a manager can change the country of a supplier's registered address";

/**
 * Whether this write is refused to its caller (Test Council S7-03): the country of a supplier's Registered address is
 * copied onto the company (lib/seat), and that country decides whether the Czech VAT register's rules apply to what we
 * pay it - a Czech haulier moved "abroad" was no longer checked against the register. So a write that leaves a supplier
 * with a Registered address in another country than the company has now is a manager's, like its bank accounts.
 * `seatCountry`: the country of the Registered address after the write; null when the address is not Registered then.
 */
export function seatCountryRefused(customer: { roles: readonly CustomerRole[]; country: string | null }, seatCountry: string | null, role: string | undefined): boolean {
  if (role === undefined || seatCountry === null || canManageSales(role) || !isSupplier(customer.roles)) return false;
  return normaliseCountry(seatCountry) !== normaliseCountry(customer.country ?? "");
}

/**
 * Refuses a plain user's change of an address that would give a supplier another seat country (Test Council S7-03;
 * Review 3 R3A-2): asked by every write of an address a person makes - the Addresses tab and the Sites tab, which
 * writes the same row. Only a write that CHANGES the seat's country is judged - the Registered address's country
 * changed, or another address made Registered - so a seat whose country already differs from the company's (older
 * data) stays anyone's to edit otherwise (Review 3, minor 1). `role` undefined: not a person's write.
 */
export async function assertSeatCountryKept(
  companyId: string,
  before: { customerId: string; types: readonly AddressType[]; country: string },
  change: { country?: string; types?: readonly AddressType[] },
  role: string | undefined,
): Promise<void> {
  if (role === undefined || canManageSales(role)) return;
  const wasSeat = before.types.includes("Registered");
  const isSeat = (change.types ?? before.types).includes("Registered");
  const country = change.country ?? before.country;
  const moved = change.country !== undefined && normaliseCountry(change.country) !== normaliseCountry(before.country);
  if (!isSeat || !((wasSeat && moved) || !wasSeat)) return;
  if (seatCountryRefused(await customerService.requireLive(before.customerId, companyId), country, role)) throw APIError.permissionDenied(SUPPLIER_SEAT_COUNTRY_MANAGERS);
}

export interface AddressInput {
  types: AddressType[];
  label?: string;
  street: string;
  city: string;
  postalCode: string;
  country: string;
}

/** An address edit: the fields sent; for its types the whole list, or the types to add to the ones it has. */
export interface AddressPatch extends Partial<AddressInput> {
  addTypes?: AddressType[];
}

// A field an address must have: trimmed, and refused when only spaces were sent.
function required(value: string, field: string): string {
  const v = value.trim();
  if (!v) throw APIError.invalidArgument(`${field} is required`);
  return v;
}

// An address's types as stored: each once, in the list's order; refused when none is left.
export function addressTypes(types: readonly AddressType[]): AddressType[] {
  const chosen = ADDRESS_TYPES.filter((t) => types.includes(t));
  if (!chosen.length) throw APIError.invalidArgument("Choose at least one type");
  return chosen;
}

// The stored form of an address: trimmed, its types in order, the country as an upper-case code.
export function addressValues(input: Partial<AddressInput>): Partial<Omit<NewCustomerAddressRecord, "companyId" | "customerId">> {
  const values: Partial<Omit<NewCustomerAddressRecord, "companyId" | "customerId">> = {};
  if (input.types !== undefined) values.types = addressTypes(input.types);
  if (input.label !== undefined) values.label = input.label.trim();
  if (input.street !== undefined) values.street = required(input.street, "street");
  if (input.city !== undefined) values.city = required(input.city, "city");
  if (input.postalCode !== undefined) values.postalCode = required(input.postalCode, "postalCode");
  if (input.country !== undefined) values.country = normaliseCountry(input.country);
  return values;
}

// What a second Billing address is answered with, by the write that met it.
const SECOND_BILLING: Record<"create" | "update" | "makeBilling", string> = {
  create: "The customer already has a billing address — add this one without Billing, then use “Use for invoices” on it",
  update: "The customer already has a billing address — use “Use for invoices” on this one to move it here",
  makeBilling: "The billing address was changed by someone else at the same moment — reload and try again",
};

// A customer has one seat and one billing address: a second live Registered or Billing address is
// refused by a unique index. So is a second site of one address, given by another save at the same
// moment (lib/addressSite).
async function oneRegistered<T>(write: () => Promise<T>, as: keyof typeof SECOND_BILLING): Promise<T> {
  try {
    return await write();
  } catch (err) {
    if (isSiteRace(err)) throw APIError.aborted(SITE_RACE);
    if (isUniqueViolation(err) && constraintOf(err) === "customer_address_one_billing") throw APIError.alreadyExists(SECOND_BILLING[as]);
    // The seat moved to another country, where another customer has the same registration number.
    if (isUniqueViolation(err) && constraintOf(err) === CUSTOMER_ICO_UNIQUE) {
      throw APIError.alreadyExists("Another customer in that country has the same registration number");
    }
    if (isUniqueViolation(err)) throw APIError.alreadyExists("The customer already has a registered address — edit that one");
    throw err;
  }
}

// A Registered address is also written to the customer's own seat columns, in the same
// transaction (see lib/seat.ts): the repository's *WithSeat writes do that.
class CustomerAddressService {
  async listByCustomer(customerId: string, companyId: string): Promise<AddressItem[]> {
    return (await customerAddressRepository.findByCustomer(customerId, companyId)).map(toAddressItem);
  }

  /** `role`: the caller's, when a person makes the write (the endpoints): a supplier's seat country is a manager's to change. */
  async create(companyId: string, customerId: string, input: AddressInput, role?: string): Promise<AddressItem> {
    const customer = await customerService.requireLive(customerId, companyId);
    if (seatCountryRefused(customer, input.types.includes("Registered") ? input.country : null, role)) throw APIError.permissionDenied(SUPPLIER_SEAT_COUNTRY_MANAGERS);
    const row = await oneRegistered(() =>
      customerAddressRepository.createWithSeat(companyId, {
        customerId,
        label: "",
        ...addressValues(input),
        types: addressTypes(input.types),
      }),
      "create",
    );
    return toAddressItem(row);
  }

  // `addTypes` instead of `types`: added to the types the address has when the write runs, under its row
  // lock. "Add to the Registered address" sent the whole list as the page had read it, so a Billing moved
  // to the address meanwhile ("Use for invoices") was taken off it again (review of system-23).
  // `expected`: the address as the Edit dialog showed it; changed by someone else since, the edit is refused.
  async update(id: string, companyId: string, input: AddressPatch, role?: string, expected?: AddressShown): Promise<AddressItem> {
    const { addTypes, ...fields } = input;
    if (addTypes !== undefined && fields.types !== undefined) throw APIError.invalidArgument("Send the types or the types to add, not both");
    const values = addressValues(fields);
    const added = addTypes === undefined ? null : addressTypes(addTypes);
    // A plain user's write that would move a supplier's seat to another country is refused before anything is written
    // (Test Council S7-03): the address as it is now, with the types and the country this write gives it.
    if (values.country !== undefined || values.types !== undefined || added) {
      const before = await customerAddressRepository.findLive(id, companyId);
      if (before) await assertSeatCountryKept(companyId, before, { country: values.country, types: values.types ?? (added ? [...before.types, ...added] : undefined) }, role);
    }
    const change =
      added || expected
        ? (locked: LockedAddress) => {
            const next = added ? { ...values, types: addressTypes([...locked.types, ...added]) } : values;
            const { types, label, street, city, postalCode, country } = next;
            if (expected && overwritesChange({ ...expected }, { ...locked }, { types, label, street, city, postalCode, country })) throw APIError.aborted(changedMeanwhile("this address"));
            return next;
          }
        : values;
    const row = await oneRegistered(() => customerAddressRepository.updateWithSeat(id, companyId, change), "update");
    if (!row) throw APIError.notFound("Address not found");
    return toAddressItem(row);
  }

  // The address made the customer's billing address: Billing moves here from the one that had it
  // (which keeps its other types, or becomes Paperwork when Billing was all it was).
  // `expectedBillingId`: the one the page showed as the billing address ("" for none); another one by now, it is refused.
  async makeBilling(id: string, companyId: string, expectedBillingId?: string): Promise<AddressItem> {
    const check = (billingId: string) => {
      if (billingId !== expectedBillingId) throw APIError.aborted(changedMeanwhile("the billing address"));
    };
    const row = await oneRegistered(() => customerAddressRepository.moveBilling(id, companyId, expectedBillingId === undefined ? undefined : check), "makeBilling");
    if (!row) throw APIError.notFound("Address not found");
    return toAddressItem(row);
  }

  async softDelete(id: string, companyId: string): Promise<void> {
    if (!(await customerAddressRepository.softDeleteWithSeat(id, companyId))) throw APIError.notFound("Address not found");
  }
}

export const customerAddressService = new CustomerAddressService();
