// Who fills the box, and who is missing (Owl Council 2, S12), as the service page says it. Pure.

export interface FillerCustomer {
  customer: string;
  wm: number;
  sharePct: number;
  shipments: number;
  sailings: number;
  /** "" when that sailing was set to Departed without a departure date. */
  lastDeparture: string;
  notSeen: boolean;
}

/** The call list: the customers not seen for four weeks, most W/M first, as text to copy. "" when none. */
export function callListText(serviceName: string, customers: readonly FillerCustomer[], fmt: (d: string) => string): string {
  const missing = customers.filter((c) => c.notSeen);
  if (!missing.length) return "";
  return [
    `${serviceName} — customers not seen for four weeks`,
    ...missing.map((c) => `${c.customer}: ${c.wm.toLocaleString("en-US", { maximumFractionDigits: 2 })} W/M on ${c.sailings} sailing${c.sailings === 1 ? "" : "s"}, last ${c.lastDeparture ? fmt(c.lastDeparture) : "one without a departure date"}`),
  ].join("\n");
}

/** What the card says when the service's sailings left with no shipment counted in them. */
export const noFillersWords = (sailings: number): string =>
  sailings === 1 ? "The sailing that left had no shipments in its box: there is no customer to list yet." : `The last ${sailings} sailings that left had no shipments in their boxes: there is no customer to list yet.`;
