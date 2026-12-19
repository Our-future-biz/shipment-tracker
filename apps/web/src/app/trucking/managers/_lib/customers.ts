import type { TruckingCockpitCustomer } from "@/hooks/useTruckingManagersCockpit";

// The Cockpit by customer (Owl Council 4, K18). Who they are and in which order is the server's (apps/api
// trucking/lib/managersCockpit cockpitCustomers): the most URGENT rows first.

const WORST = 5;

export const worstCustomers = (customers: readonly TruckingCockpitCustomer[]): TruckingCockpitCustomer[] => customers.filter((c) => c.urgent > 0).slice(0, WORST);

/** "22 in work, 3 URGENT, 5 ATTENTION" */
export const customerFigures = (c: TruckingCockpitCustomer): string => [`${c.inWork} in work`, `${c.urgent} URGENT`, `${c.attention} ATTENTION`].join(", ");

/** One the page is narrowed to that has nothing left in work has no name to show. */
export const customerName = (customers: readonly TruckingCockpitCustomer[], id: string): string => customers.find((c) => c.id === id)?.name || "a customer with nothing in work";

/** By name, each with its rows; the chosen one stays in the list. */
export function customerOptions(customers: readonly TruckingCockpitCustomer[], chosen: string | null): { value: string; label: string }[] {
  const options = customers.map((c) => ({ value: c.id, label: `${c.name || "(no name)"} (${c.urgent + c.attention} of ${Math.max(c.inWork, c.urgent + c.attention)})` })).sort((a, b) => a.label.localeCompare(b.label, "cs"));
  return chosen && !customers.some((c) => c.id === chosen) ? [{ value: chosen, label: "Nothing in work" }, ...options] : options;
}
