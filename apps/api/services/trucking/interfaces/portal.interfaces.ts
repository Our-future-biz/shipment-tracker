// The haulier portal: its users as the app manages them and what a logged-in haulier sees. Never a
// customer's price, a margin, another haulier, a Pick-up PIN or an internal note.

export interface PortalUserItem {
  id: string;
  haulierCustomerId: string;
  email: string;
  name: string;
  phone: string;
  /** INVITED = the password was never set; LOCKED = too many wrong passwords (15 minutes) */
  status: "INVITED" | "ACTIVE" | "DISABLED" | "LOCKED";
  lastLoginAt: string | null;
  createdAt: string;
}

export interface PortalMe {
  userName: string;
  email: string;
  haulierName: string;
  ourCompany: string;
}

/** Whose account a live set-password link is for, shown on its page (user council E15). */
export interface PortalSetPasswordLink extends PortalMe {
  /** INVITE: a new account; RESET: a new password for an existing one */
  kind: "INVITE" | "RESET";
}

export type PortalOrderKind = "FTL" | "PICKUP_RUN" | "LINEHAUL" | "DELIVERY_RUN" | "PARTNER_DELIVERY";

export interface PortalOrderItem {
  /** The trip id, or the leg id of a partner delivery */
  id: string;
  kind: PortalOrderKind;
  /** The trip ref, or the consignment ref of a partner delivery */
  ref: string;
  /** YYYY-MM-DD */
  date: string;
  status: string;
  from: string;
  to: string;
  stops: number;
  palletPlaces: number;
  weightKg: number;
  /** The agreed (buy) price only */
  agreedPrice: { total: number; currency: string } | null;
  /** "Confirm the order", "Upload POD for 2 stops", … */
  needsAction: string | null;
}

export interface PortalStop {
  consignmentRef: string;
  consignmentId: string;
  kind: "PICKUP" | "DELIVERY";
  name: string;
  street: string;
  postcode: string;
  city: string;
  /** In Prague time, as the transport order prints it; an Express fixed date's delivery with no window says the agreed day ("21 Oct 2026") */
  windowText: string;
  contact: string;
  reference: string;
  notes: string;
  avizaceRequired: boolean;
  load: { pieces: number; palletPlaces: number; ldm: number; weightKg: number; adr: string | null; tailLift: boolean };
  deliveredAt: string | null;
  podUploaded: boolean;
  /**
   * Delivered may be stamped here now: a stop the haulier hands the goods over at (not a line
   * haul's drop at a depot), not delivered yet, after the pick-up (FTL) or our warehouse's gate-in
   * (groupage), on an order not rejected. The portal offers it only then.
   */
  canDeliver: boolean;
  /** The POD may be uploaded here now: such a stop, the order confirmed, no POD yet, its stamps possible. */
  canUploadPod: boolean;
}

/**
 * An order in full: every field of PortalOrderItem, with `stops` the stops themselves (their
 * number is stops.length). Written out rather than extended, as TypeScript does not let an
 * extending interface turn `stops: number` into a list.
 */
export interface PortalOrder {
  id: string;
  kind: PortalOrderKind;
  ref: string;
  date: string;
  status: string;
  from: string;
  to: string;
  stops: PortalStop[];
  palletPlaces: number;
  weightKg: number;
  agreedPrice: { total: number; currency: string } | null;
  needsAction: string | null;
  vehicleText: string;
  plates: string;
  driver: string;
  /** The truck and driver as we have them, prefilled at Confirm (Owl Council 3, D27) */
  vehicle: { tractorPlate: string; trailerPlate: string; driverName: string; driverPhone: string };
  /** Our carrier conditions to accept at Confirm (D27); null while none are set */
  conditions: { version: number; text: string } | null;
  /** Some stop contacts are no longer shown: 14 days after the delivery (Owl Council 3, C9) */
  contactsHidden: boolean;
  confirmation: { status: "AWAITING" | "CONFIRMED" | "REJECTED"; at: string | null; by: string | null };
  /** The order was changed after it was sent: no Confirm or Loaded until the new order comes (Test Council S10-01) */
  orderChanged: boolean;
  /** When the order shown was sent (ISO): sent back with a Confirm (S8-11) */
  sentAt: string | null;
  stamps: { loaded: string | null; departed: string | null; arrived: string | null };
  /** Newest first */
  history: { at: string; text: string }[];
}
