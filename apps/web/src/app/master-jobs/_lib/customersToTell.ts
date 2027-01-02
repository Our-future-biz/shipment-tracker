import type { controllers, interfaces } from "@/lib/api/client";
import { missingDateOf, noticeDatesText, recordedKind, type NoticeDates, type NoticeKindValue } from "@/lib/customerDraft";
import { businessDateTime, formatDate } from "@/lib/date";

// The words and the rules of a master job's "Customers to tell" (Council Outlay 17, H3). Pure.

export type CustomerToTell = interfaces.MasterJobCustomerToTell;
export type Party = "customer" | "consignee";

const datesOf = (c: CustomerToTell): NoticeDates => ({ eta: c.etaPod, warehouse: c.etaWarehouse, delivery: c.plannedDelivery });

/** The consignee when the customer is an overseas agent and the consignee can be told (D19), else the customer. */
export const usualParty = (c: CustomerToTell): Party => (c.customerIsAgent && c.consignee ? "consignee" : "customer");

/** Both can be told, so the row offers the choice. */
export const offersParty = (c: CustomerToTell): boolean => c.customerIsAgent && !!c.consignee;

/** Something they do not know yet: never told, a date they were told has moved, or rolled since. Nothing once it is delivered. */
export const isToTell = (c: CustomerToTell): boolean => !c.delivered && (!c.told || c.rolled || c.moved.length > 0);

/** What there is to tell them. The ETA first: its message carries the other dates too. */
export function kindToTell(c: CustomerToTell): NoticeKindValue {
  if (c.rolled) return "rolled";
  if (!c.told) return /import/i.test(c.tradeDirection) && !c.arrived && c.etaPod ? "arrival_notice" : "status";
  const moved = new Set(c.moved.map((m) => m.what));
  if (moved.has("ETA")) return c.etaPod ? "eta_change" : "status";
  if (moved.has("ETA warehouse")) return c.etaWarehouse ? "warehouse_eta_change" : "status";
  if (moved.has("Delivery")) return c.plannedDelivery ? "delivery_advice" : "status";
  return "status";
}

/** A tick: what there was to tell, to whom and by which dates, as the person saw it. */
export interface Tick {
  kind: NoticeKindValue;
  toTell: boolean;
  party: Party;
  company: string;
  dates: string;
}
const companyOf = (c: CustomerToTell, party: Party): string => (party === "consignee" ? c.consignee : c.customer);
export const tickOf = (c: CustomerToTell, party: Party): Tick => ({ kind: kindToTell(c), toTell: isToTell(c), party, company: companyOf(c, party), dates: JSON.stringify(datesOf(c)) });

/**
 * Whether a tick still says what was ticked: gone once the customer was told meanwhile, a date changed or another one is to
 * be told. `again`: refused as told already, so only the dates and who is told count - it may be recorded all the same.
 */
export function tickStands(c: CustomerToTell, party: Party, tick: Tick | undefined, again: boolean): boolean {
  if (!tick) return false;
  const now = tickOf(c, party);
  return tick.party === party && tick.company === now.company && tick.dates === now.dates && (again || (tick.kind === now.kind && tick.toTell === now.toTell));
}

/** Why the row can't be ticked, or null. */
export function tickRefusal(c: CustomerToTell, party: Party): string | null {
  if (!companyOf(c, party)) return "No customer on the shipment";
  return missingDateOf(kindToTell(c), datesOf(c));
}

export const lastToldWords = ({ told }: CustomerToTell): string =>
  told ? [told.label, businessDateTime(told.at), told.toldTo && `to ${told.toldTo}`, told.by && `by ${told.by}`].filter(Boolean).join(" · ") : "";

/** What it is now: that it arrived, and the dates that moved, from and to, else the dates there are. */
export function nowWords(c: CustomerToTell): string {
  if (c.delivered) return "Delivered";
  const moved = c.moved.map((m) => `${m.what} ${formatDate(m.told)} → ${m.now ? formatDate(m.now) : "no date"}`);
  const words = [c.rolled ? "Rolled to a later sailing" : "", ...moved].filter(Boolean);
  // Once it arrived its ETA is no news any more.
  const arrived = c.arrivedOn ? `Arrived ${formatDate(c.arrivedOn)}` : "";
  const now = words.length > 0 ? words.join(" · ") : noticeDatesText(arrived ? { ...datesOf(c), eta: null } : datesOf(c));
  return [arrived, now].filter(Boolean).join(" · ") || "No dates yet";
}

/** What one is recorded with. `seenTold`: the notice they were already told the same by, once the person was shown it; `kind`: what was ticked. */
export const toldInput = (c: CustomerToTell, party: Party, seenTold = "", kind = kindToTell(c)): controllers.ToldCustomerInput => ({
  shipmentId: c.shipmentId,
  kind: recordedKind(kind),
  party,
  shownTo: companyOf(c, party),
  dates: { etaPod: c.etaPod, etaWarehouse: c.etaWarehouse, plannedDelivery: c.plannedDelivery },
  seenTold,
});
