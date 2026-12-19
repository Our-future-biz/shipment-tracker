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
