import type { ConsignmentScope, ConsignmentStatus } from "./interfaces";

// Trucking → Managers (Council Outlay 16): what the page's Cockpit tab shows. Plain shapes; the rules
// are lib/consignmentSignals (what is wrong) and lib/managersCockpit (which card, tile and order).

/** The signal tiles; each narrows the two cards to its rows (?signal=). */
export type TruckingCockpitSignal = "noTruck" | "haulier" | "notPickedUp" | "late" | "exceptions" | "podMissing" | "podToCheck" | "noticeDue" | "toApprove" | "toTell" | "toComplete";

export interface TruckingCockpitTag {
  /** In the words of the Consignments list's "Needs attention" */
  text: string;
  urgent: boolean;
  /** The signal tile that counts it */
  kind: TruckingCockpitSignal;
  /** The shipment whose claims file the tag opens; left out on every other tag */
  claimsOf?: string;
}

/** One consignment that needs someone. */
export interface TruckingCockpitRow {
  id: string;
  /** "TCZ2026000001" */
  ref: string;
  shipmentId: string;
  jobNumber: string;
  scope: ConsignmentScope;
  status: ConsignmentStatus;
  customer: string;
  /** As the Consignments list's Haulier column: an LTL delivery may have one before its pick-up does; "" when none */
  haulier: string;
  /** YYYY-MM-DD */
  pickupDate: string;
  promisedDate: string | null;
  /** The urgent ones first */
  tags: TruckingCockpitTag[];
}

export interface TruckingCockpitList {
  /** Every row of the card, also those past the limit */
  total: number;
  rows: TruckingCockpitRow[];
}

/** The list tiles: each counts exactly the consignments of the Consignments list's view of the same name. */
export interface TruckingCockpitLists {
  pickupToday: number;
  pickupNext: number;
  onRoad: number;
  deliveryToday: number;
  atWarehouse: number;
  /** Dangerous goods and Express: not picked up, with a pick-up at most two working days ahead */
  adrSoon: number;
  expressSoon: number;
}

/** A row with two signals of one tile is counted once. */
export interface TruckingCockpitSignals {
  noTruck: number;
  haulier: number;
  notPickedUp: number;
  late: number;
  exceptions: number;
  podMissing: number;
  podToCheck: number;
  noticeDue: number;
  toApprove: number;
  toTell: number;
  toComplete: number;
}

/** Companies of the consignments not picked up yet that nobody screened against the sanctions lists, or not lately. */
export interface TruckingCockpitScreening {
  customers: number;
  hauliers: number;
}

export interface TruckingCockpitHauliers {
  /** Profiles, or changes to one, a manager has not approved */
  waitingApproval: number;
  /** Blocked by a manager */
  blocked: number;
  /** …and the trips those still have open */
  blockedOpenTrips: number;
  /** An approved insurance or licence ends within 30 days */
  expiring: number;
}

/** Updates Trucking owes the jobs. */
export interface TruckingCockpitHealth {
  /** Waiting longer than this many minutes */
  staleMinutes: number;
  waiting: number;
  /** Failed for good: a manager sends them again on the consignment */
  failed: number;
  /** On how many consignments */
  failedConsignments: number;
  /** The consignments with a failed one, the first few */
  failedOn: { id: string; ref: string }[];
}

export interface TruckingManagersCockpit {
  /** When it was worked out (ISO) */
  asOf: string;
  /** The Prague day it was judged by */
  today: string;
  lists: TruckingCockpitLists;
  signals: TruckingCockpitSignals;
  urgent: TruckingCockpitList;
  attention: TruckingCockpitList;
  /** False when the cargo claims of the jobs could not be read: none is counted */
  claimsKnown: boolean;
  /** LTL consignments that cannot be planned: our warehouse's address is not set */
  ltlWithoutHub: number;
  /** Each null when it could not be read: not known is not zero */
  screening: TruckingCockpitScreening | null;
  hauliers: TruckingCockpitHauliers | null;
  health: TruckingCockpitHealth | null;
  /** What the setup checklist (Trucking settings) still has "to do", by title */
  setupToDo: string[] | null;
  /** What could not be read, in plain words */
  notKnown: string[];
}

// ---- the Approvals tab (Council Outlay 16, step 4) ------------------------------------------------

/** What waits for a manager, in the order of the page. */
export type TruckingApprovalQueue = "margin" | "notice" | "invoice" | "haulier" | "buyPrice" | "cover" | "exception" | "charges";

/** What is answered on the page itself (D14); every other row opens its record. */
export interface TruckingApprovalAct {
  kind: "margin" | "notice" | "company";
  /** The consignment, or the company waiting for Company approval (Sales → Managers) */
  id: string;
  /** A notice's key; "" otherwise */
  key: string;
}

/**
 * yours: the reader may answer it; another: four eyes, another manager must; waitsFirst: something else comes
 * first (papers missing); decided: an exception decided and not closed, listed so nothing open is out of sight.
 */
export type TruckingApprovalState = "yours" | "another" | "waitsFirst" | "decided";

export interface TruckingApprovalRow {
  /** Unique on the page */
  id: string;
  /** "TCZ2026000001", "FV 2026/0070", a haulier's or a tariff's name */
  ref: string;
  /** The customer or the haulier it is about */
  who: string;
  /** What is asked for, in a sentence */
  text: string;
  /** Who booked, entered or prepared it; "" when not known */
  by: string;
  /** Since when it waits (ISO); null when not kept */
  since: string | null;
  level: "urgent" | "attention" | null;
  state: TruckingApprovalState;
  /** Why the reader may not answer it, or what comes first; "" when they may */
  why: string;
  /** Every manager at work today is barred by four eyes (D17) */
  nobodyHere: boolean;
  /** The optional note of whoever booked it (D15) */
  note: { text: string; byName: string; at: string } | null;
  amount: { value: number; currency: "CZK" | "EUR" } | null;
  href: string;
  act: TruckingApprovalAct | null;
}

/** An answer given in the last 30 days. */
export interface TruckingApprovalAnswer {
  id: string;
  title: string;
  reason: string;
  byName: string;
  at: string;
  href: string;
}

export interface TruckingManagersApprovals {
  asOf: string;
  /** Each queue's rows; null when it could not be read (not known is not zero) */
  queues: Record<TruckingApprovalQueue, TruckingApprovalRow[] | null>;
  /** Waiting for a manager now, without what waits for something else first or is decided already */
  waiting: number;
  /** Of those, the ones the reader may answer: the bell's figure (D16) */
  yours: number;
  answered: TruckingApprovalAnswer[] | null;
  /** What could not be read, in plain words */
  notKnown: string[];
}

/** The queues a dispatcher may leave a note for. */
export type TruckingApprovalNoteQueue = "margin" | "cover";

export interface TruckingApprovalNote {
  text: string;
  byName: string;
  at: string;
}
