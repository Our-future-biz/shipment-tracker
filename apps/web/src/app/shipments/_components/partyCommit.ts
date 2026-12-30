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

/** A party as a field showed it when it was opened. */
export interface PartySeen {
  name: string;
  customerId?: string | null;
}

/** Whether a party left in its field is another one than the field was opened on: another name, or another link. */
export const partyChanged = (party: { name: string; customerId: string | null }, saw: PartySeen): boolean =>
  party.name !== saw.name.trim() || party.customerId !== (saw.customerId || null);

/**
 * The companies as the box offers them. The list marks by itself the first option whose value begins with the typed
 * text, and an arrow key then went on to the second: the value is the id after a line break, which nobody types.
 */
export const companyOptions = (companies: readonly PartyCompany[]) => companies.slice(0, 8).map((c) => ({ value: `\n${c.id}`, id: c.id, label: c.companyName }));

/**
 * Tab out of the box with the list of companies open: the list holds the focus back, and a second press was needed.
 * With no company marked it is not told of the key, and the text is saved as the box is left; a marked one (`marked`)
 * is taken by it, and the focus goes on all the same.
 */
export function tabOut(e: { stopPropagation: () => void; nativeEvent: { preventDefault: () => void } }, marked: boolean): void {
  // On the browser's own event: the list is told of the key by another event of React's than this one.
  if (marked) e.nativeEvent.preventDefault = () => undefined;
  else e.stopPropagation();
}

/**
 * partyCommit for a name whose companies are still to be looked up (`find`). `unread`: they could not be, so the name
 * is kept as text, and that has to be said.
 */
export async function lookUpParty(
  typed: string,
  current: PartySeen,
  find: (name: string) => Promise<readonly PartyCompany[]>,
  customersOnly: boolean,
): Promise<{ result: PartyCommit; unread: boolean }> {
  const name = typed.trim();
  const known = !name || (name === current.name.trim() && !!current.customerId);
  const companies = known ? [] : await find(name).catch(() => null);
  return { result: partyCommit(typed, current, companies ?? [], customersOnly), unread: companies === null };
}

/** Said when a name was saved as text because the companies could not be read. */
export const unlinkedNameMessage = (label: string, name: string) =>
  `${label}: "${name}" was entered as text, with no link to a company: the Customer Database could not be read. Open the field again later to link it.`;

/** The sentence shown when a supplier's name is typed as the Customer (SHP-0168). */
export const refusedCustomerMessage = (companyName: string) =>
  `${companyName} is not a customer in the Customer Database (it has no Direct Account role), so it cannot be this shipment's Customer. Give it the Direct Account role there, or pick a customer.`;
