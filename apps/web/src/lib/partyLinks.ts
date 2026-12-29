import type { interfaces } from "@/lib/api/client";

/** Shipment fields holding a party name, each with the CRM customer id it links to. */
export type PartyField = "customer" | "shipper" | "consignee" | "agent" | "principalParty";

/** The field that keeps the Customer Database id of each party name. */
export const PARTY_ID_FIELD = {
  customer: "customerId",
  shipper: "shipperId",
  consignee: "consigneeId",
  agent: "agentId",
  principalParty: "principalPartyId",
} as const satisfies Record<PartyField, keyof interfaces.ShipmentItem>;

/** Shipment fields holding a contact person's name, each with the field that keeps the contact's id. */
export const CONTACT_ID_FIELD = {
  customerPic: "customerPicContactId",
  shipperContact: "shipperContactId",
  consigneeContact: "consigneeContactId",
  agentPic: "agentPicContactId",
} as const satisfies Record<string, keyof interfaces.ShipmentItem>;
export type ContactField = keyof typeof CONTACT_ID_FIELD;

/** A party or a contact as its field showed it when it was opened: the name, with the id of the record it is linked to. */
export interface LinkSeen {
  name: string;
  id?: string | null;
}

/**
 * What the save of a party or a contact is held to (`expected`): the record it was linked to - its name follows the
 * Customer Database by itself - or its name while it was linked to none.
 */
export const linkHeldTo = (field: PartyField | ContactField, saw: LinkSeen): Record<string, string> => {
  const idField = isPartyField(field) ? PARTY_ID_FIELD[field] : CONTACT_ID_FIELD[field];
  return saw.id ? { [idField]: saw.id } : { [idField]: "", [field]: saw.name };
};

export const isPartyField = (field: string): field is PartyField => field in PARTY_ID_FIELD;
export const isContactField = (field: string): field is ContactField => field in CONTACT_ID_FIELD;
