// The messages to a sailing's customers (Council Outlay 19, S3, S4): who each ticked shipment's message goes to, in which
// language, and what it can say. The web writes the text; the app sends nothing. Pure.

import type { CustomerContactRef, CustomerRef } from "../../customers/interfaces/interfaces";
import type { MessageContact, MessageParty, MessageRecipient } from "../interfaces/interfaces";
import { isAgentCompany } from "./customersToTell";

/** The people on a shipment, as its message needs them. */
export interface MessagePeople {
  customer: string;
  customerId: string | null;
  customerPic: string;
  customerPicContactId: string | null;
  consignee: string;
  consigneeId: string | null;
  consigneeContact: string;
  consigneeContactId: string | null;
}

/** The companies and contacts the Customer Database answered with. */
export interface KnownCompanies {
  customers: ReadonlyMap<string, CustomerRef>;
  contacts: readonly CustomerContactRef[];
}

/**
 * Who a shipment's message is for: its customer, or - where that is an overseas agent and the consignee is another company
 * of the Customer Database - the consignee, as Tell the customer takes it (Council Outlay 17, D19).
 */
export function partyOf(s: Pick<MessagePeople, "customerId" | "consigneeId">, customers: KnownCompanies["customers"]): MessageParty {
  const customer = s.customerId ? customers.get(s.customerId) : undefined;
  return s.consigneeId && s.consigneeId !== s.customerId && customers.has(s.consigneeId) && isAgentCompany(customer && { roles: customer.roles ?? [] }) ? "consignee" : "customer";
}

/** The person it goes to: the one named on the shipment, by id and else by name, with an e-mail; else the company's main contact; else the name typed on the shipment. */
function contactOf(companyId: string | null, contactId: string | null, name: string, contacts: readonly CustomerContactRef[]): MessageContact | null {
  const own = contacts.filter((c) => c.customerId === companyId);
  const typed = name.trim();
  const named = own.find((c) => c.id === contactId) ?? (typed ? own.find((c) => c.name.trim().toLowerCase() === typed.toLowerCase()) : undefined);
  if (named?.email.trim()) return { name: named.name.trim(), email: named.email.trim(), from: "shipment" };
  const main = own.find((c) => c.isMain && c.email.trim());
  if (main) return { name: main.name.trim(), email: main.email.trim(), from: "main" };
  if (named || typed) return { name: (named?.name ?? typed).trim(), email: "", from: "shipment" };
  // With no address anywhere, the main contact can still be greeted by name.
  const greeted = own.find((c) => c.isMain && c.name.trim());
  return greeted ? { name: greeted.name.trim(), email: "", from: "main" } : null;
}

export function recipientOf(s: MessagePeople, known: KnownCompanies): { recipient: MessageRecipient; contact: MessageContact | null } {
  const party = partyOf(s, known.customers);
  const [id, typed, contactId, person] = party === "consignee" ? [s.consigneeId, s.consignee, s.consigneeContactId, s.consigneeContact] : [s.customerId, s.customer, s.customerPicContactId, s.customerPic];
  const company = id ? known.customers.get(id) : undefined;
  return {
    recipient: { party, id: id ?? null, name: company?.companyName || typed.trim(), language: company?.language ?? null, ...(party === "consignee" ? { agent: s.customer.trim() } : {}) },
    contact: contactOf(id ?? null, contactId, person, known.contacts),
  };
}
