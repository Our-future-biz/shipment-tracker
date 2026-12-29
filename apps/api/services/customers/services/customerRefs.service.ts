import { customerRepository } from "../repositories/customer.repository";
import { contactRepository } from "../repositories/contact.repository";
import type { CustomerContactRef, CustomerRef, NamedCustomerRef } from "../interfaces/interfaces";
import { screeningNameKey } from "../../../lib/screening";
import { isUuid } from "../../../lib/uuid";

class CustomerRefsService {
  /** Live customers of the company among `customerIds`, and their live contacts. */
  async refs(companyId: string, customerIds: string[]): Promise<{ customers: CustomerRef[]; contacts: CustomerContactRef[] }> {
    // Anything but an id matches nothing, as an unknown id does: Postgres would refuse it in a uuid column.
    const ids = [...new Set(customerIds.filter(isUuid).map((id) => id.toLowerCase()))];
    if (!ids.length) return { customers: [], contacts: [] };
    const [customers, contacts] = await Promise.all([
      customerRepository.refsByIds(companyId, ids),
      contactRepository.refsByCustomers(companyId, ids),
    ]);
    return { customers, contacts };
  }

  /**
   * Live customers of the company whose name, now or before a rename, reads as one of `nameKeys`: their names are
   * compared here, the way the typed names are made (as screening.service matchedNamed does).
   */
  async named(companyId: string, nameKeys: string[]): Promise<NamedCustomerRef[]> {
    const wanted = new Set(nameKeys.filter((key) => key !== ""));
    if (wanted.size === 0) return [];
    return (await customerRepository.namesOf(companyId)).filter((c) => [c.companyName, ...c.formerNames].some((name) => wanted.has(screeningNameKey(name))));
  }
}

export const customerRefsService = new CustomerRefsService();
