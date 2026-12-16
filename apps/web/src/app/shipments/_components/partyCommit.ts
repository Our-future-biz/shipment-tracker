// What leaving a party field (Customer / Shipper / Consignee) with a typed name does, on the list and the
// detail page alike.
export interface PartyCompany {
  id: string;
  companyName: string;
  roles: readonly string[];
}

export type PartyCommit =
  | { kind: "set"; name: string; customerId: string | null }
  // The typed name is a company in the database without the Customer role: refused, the value kept.
  | { kind: "refuse"; companyName: string };

/**
 * The name as it was keeps its link (also to a company since left without the Customer role, K13). A typed
 * name links the company of that exact name that could have been picked. Otherwise it is kept as free text,
 * unlinked - except the shipment's Customer typed as the exact name of a supplier: the server refuses that
 * company as the Customer, and saving its name unlinked would drop the link to the real customer and get
 * round the rule without a word, so it is refused instead (SHP-0168). A name left as it was is never
 * refused: it was not typed, so clicking into the field and out again says nothing and changes nothing.
 */
export function partyCommit(
  typed: string,
  current: { name: string; customerId?: string | null },
  companies: readonly PartyCompany[],
  customersOnly: boolean,
): PartyCommit {
  const name = typed.trim();
  const unchanged = name === current.name.trim();
  if (unchanged && current.customerId) return { kind: "set", name, customerId: current.customerId };
  const same = companies.filter((c) => c.companyName.trim().toLowerCase() === name.toLowerCase());
  const pickable = customersOnly ? same.filter((c) => c.roles.includes("customer")) : same;
  if (pickable[0]) return { kind: "set", name, customerId: pickable[0].id };
  if (customersOnly && name && same[0] && !unchanged) return { kind: "refuse", companyName: same[0].companyName };
  return { kind: "set", name, customerId: null };
}

/** The sentence shown when a supplier's name is typed as the Customer (SHP-0168). */
export const refusedCustomerMessage = (companyName: string) =>
  `${companyName} is not a customer in the Customer Database (it has no Customer role), so it cannot be this shipment's Customer. Give it the Customer role there, or pick a customer.`;
