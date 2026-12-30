import { Topic } from "encore.dev/pubsub";

/** One line of the shipment's History: a cost line as it read before and after ("" for none: added, or deleted). */
export interface ShipmentCostChange {
  /** The history line's own id: the event delivered twice writes it once. */
  id: string;
  what: "buying" | "selling" | "copied";
  before: string;
  after: string;
}

export interface ShipmentCostsChangedEvent {
  companyId: string;
  shipmentId: string;
  /** Who made the change. */
  userId: string;
  /** When, as ISO. */
  changedAt: string;
  changes: ShipmentCostChange[];
}

// Published once a person's change of a shipment's Costs Breakdown is saved, for the shipment's History.
export const shipmentCostsChanged = new Topic<ShipmentCostsChangedEvent>("shipment-costs-changed", {
  deliveryGuarantee: "at-least-once",
});

export interface MasterJobCostChange {
  /** The change's own id: the event delivered twice writes one line. */
  id: string;
  /** A cost line, or the split having been processed. */
  what: "line" | "split";
  before: string;
  after: string;
}

export interface MasterJobCostsChangedEvent {
  companyId: string;
  masterJobId: string;
  userId: string;
  /** When, as ISO. */
  changedAt: string;
  changes: MasterJobCostChange[];
}

// Published once a person's change of a master job's costs is saved, for the master job's history.
export const masterJobCostsChanged = new Topic<MasterJobCostsChangedEvent>("master-job-costs-changed", {
  deliveryGuarantee: "at-least-once",
});
