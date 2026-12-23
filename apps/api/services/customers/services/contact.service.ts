import { APIError } from "encore.dev/api";
import { contactRepository, type ContactPatch } from "../repositories/contact.repository";
import type { NewContactRecord } from "../schemas/contact.schema";
import { isUniqueViolation } from "../../../lib/db/errors";
import type { ContactItem, ContactRole, ContactShown } from "../interfaces/interfaces";
import { changedMeanwhile, overwritesChange } from "../lib/changedMeanwhile";
import { toContactItem } from "../lib/mappers";
import { customerService } from "./customer.service";
import { assertContactPhone } from "../../../lib/phone";
import { deliverCustomerEvents } from "./customerEvents.service";

export interface ContactInput {
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  role?: ContactRole;
  isMain?: boolean;
}

// Two saves making different contacts the main one at the same moment: the one-main index refuses the second.
const MAIN_RACE = "Another contact of this customer was made the main one at the same moment - reload and try again";
const oneMain = async <T>(write: () => Promise<T>): Promise<T> => {
  try {
    return await write();
  } catch (err) {
    if (isUniqueViolation(err)) throw APIError.aborted(MAIN_RACE);
    throw err;
  }
};

export const fullName = (firstName: string, lastName: string) => [firstName.trim(), lastName.trim()].filter(Boolean).join(" ");

/** The trimmed name parts and the full name; both parts are required, as for a new customer's first contact. */
export function contactNames(firstName: string, lastName: string): { firstName: string; lastName: string; name: string } {
  const first = firstName.trim();
  const last = lastName.trim();
  // Other services copy the full name from the change event, so it is never blank or half a name.
  if (!first || !last) throw APIError.invalidArgument("The contact person needs a first and a last name");
  return { firstName: first, lastName: last, name: fullName(first, last) };
}

class ContactService {
  async listByCustomer(customerId: string, companyId: string): Promise<ContactItem[]> {
    return (await contactRepository.findByCustomer(customerId, companyId)).map(toContactItem);
  }

  // `takenPhone`: a number taken in already (a registration's, judged as its form was sent): not judged again.
  async create(companyId: string, customerId: string, input: ContactInput, takenPhone?: string): Promise<ContactItem> {
    const names = contactNames(input.firstName, input.lastName);
    assertContactPhone(input.phone, "Phone", takenPhone);
    await customerService.requireLive(customerId, companyId);
    const values: Omit<NewContactRecord, "companyId"> = {
      customerId,
      ...names,
      email: input.email ?? "",
      phone: input.phone ?? "",
      role: input.role ?? "Logistics Manager",
      isMain: input.isMain ?? false,
    };
    // Made the main contact, the customer's other main one stops being it in the same transaction.
    const row = await oneMain(() => contactRepository.createInCustomer(companyId, values));
    return toContactItem(row);
  }

  // The contact's own customer is used (not one sent by the client), so making it the main
  // contact can only clear the flag on that customer's other contacts.
  // `expected`: the contact as the dialog showed it; changed by someone else since, the edit is refused.
  async update(id: string, companyId: string, input: Partial<ContactInput>, expected?: ContactShown): Promise<ContactItem> {
    const existing = await contactRepository.getByIdForCompany(id, companyId);
    if (!existing) throw APIError.notFound("Contact not found");
    const patch: ContactPatch = {};
    // A rename needs both parts; an old one-word contact keeps its name through other edits.
    if (input.firstName !== undefined || input.lastName !== undefined) {
      Object.assign(patch, contactNames(input.firstName ?? existing.firstName, input.lastName ?? existing.lastName));
    }
    if (input.email !== undefined) patch.email = input.email;
    if (input.phone !== undefined) {
      // The dialog sends its number trimmed.
      assertContactPhone(input.phone.trim(), "Phone", existing.phone.trim());
      patch.phone = input.phone;
    }
    if (input.role !== undefined) patch.role = input.role;
    if (input.isMain !== undefined) patch.isMain = input.isMain;
    // Made the main contact, the customer's other main one stops being it in the same transaction,
    // so a refused or failed edit changes nothing.
    const row = await oneMain(() =>
      expected
        ? contactRepository.updateInCustomer(id, companyId, existing.customerId, patch, (stored) => {
            const { firstName, lastName, email, phone, role, isMain } = stored;
            if (overwritesChange({ ...expected }, { firstName, lastName, email, phone, role, isMain }, { ...patch })) throw APIError.aborted(changedMeanwhile("this contact"));
          })
        : contactRepository.updateInCustomer(id, companyId, existing.customerId, patch),
    );
    if (!row) throw APIError.notFound("Contact not found");
    // The services that copy the contact's name, e-mail or phone (a shipment's Customer's PIC, open quotes, …)
    // are told by the event the edit owes (contactRepository), published now or by its outbox.
    await deliverCustomerEvents(row.customerId);
    return toContactItem(row);
  }

  // The event carries the name, e-mail and phone the contact had when it was deleted.
  async softDelete(id: string, companyId: string): Promise<void> {
    const row = await contactRepository.softDeleteForCompany(id, companyId);
    if (!row) throw APIError.notFound("Contact not found");
    await deliverCustomerEvents(row.customerId);
  }
}

export const contactService = new ContactService();
