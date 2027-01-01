import type { MasterJobCustomerToTell, TrackingCustomerNotice } from "../interfaces/interfaces";
import type { ShipmentCustomerNoticeRecord } from "../schemas/shipmentCustomerNotice.schema";
import type { ShipmentRecord } from "../schemas/shipment.schema";
import { NOTICE_KINDS, datesToTell, isNoticeKind, toldDifferences } from "./customerNotice";

// The customers of a master job's shipments to tell (Council Outlay 17, H3): whom, what they were last told and what it
// is now. Pure.

/** A company of the Customer Database, as far as telling it goes. */
export interface Party {
  roles: readonly string[];
}

/** An overseas agent: its shipment's notice is meant for the consignee (D19). */
export const isAgentCompany = (party: Party | undefined): boolean => !!party && party.roles.some((role) => role === "agent" || role === "handling_agent");

export const noticeItemOf = (n: ShipmentCustomerNoticeRecord, nameOf: (id: string | null) => string): TrackingCustomerNotice => ({
  id: n.id,
  kind: n.kind,
  label: isNoticeKind(n.kind) ? NOTICE_KINDS[n.kind] : n.kind,
  channel: n.channel,
  toldTo: n.toldTo,
  subject: n.subject,
  note: n.note,
  etaPod: n.etaPod,
  etaWarehouse: n.etaWarehouse,
  plannedDelivery: n.plannedDelivery,
  by: nameOf(n.toldById),
  at: n.createdAt.toISOString(),
});

export interface ToTellFacts {
  /** Its latest notice of any kind. */
  told: ShipmentCustomerNoticeRecord | undefined;
  /** When it was last recorded as rolled, while that is still open. */
  rolledAt: Date | null;
  leftBehind: boolean;
  parties: ReadonlyMap<string, Party>;
  nameOf: (id: string | null) => string;
}

export function customerToTell(s: ShipmentRecord, { told, rolledAt, leftBehind, parties, nameOf }: ToTellFacts): MasterJobCustomerToTell {
  // The consignee can be told only as a company of the Customer Database, and not when it is the customer itself.
  const consignee = s.consigneeId && s.consigneeId !== s.customerId && parties.has(s.consigneeId) ? s.consigneeId : null;
  return {
    shipmentId: s.id,
    jobNumber: s.jobNumber,
    tradeDirection: s.tradeDirection,
    customer: s.customer,
    consignee: consignee ? s.consignee : "",
    customerIsAgent: isAgentCompany(s.customerId ? parties.get(s.customerId) : undefined),
    leftBehind,
    arrivedOn: s.actualArrival || null,
    arrived: !!s.actualArrival,
    delivered: !!s.actualDeliveryDate,
    ...datesToTell(s),
    told: told ? noticeItemOf(told, nameOf) : null,
    moved: told ? toldDifferences(told, s).map(({ what, told: was, now }) => ({ what, told: was, now })) : [],
    rolled: !!rolledAt && (!told || rolledAt > told.createdAt),
  };
}
