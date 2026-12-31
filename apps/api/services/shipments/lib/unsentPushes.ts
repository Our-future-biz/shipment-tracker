import type { OutboxTarget, ShipmentChanges } from "../../../lib/shipmentPush";

// What a shipment could not pass on for good, in words, for the managers' "Not sent" line. Pure.

/** The fields of the shipment, by the names its page shows them under. */
const FIELD_NAMES: Record<keyof ShipmentChanges, string> = {
  pickupDate: "Pick-Up Date",
  plateNumber: "Plate number",
  estimatedArrival: "ETA",
  etaWarehouse: "ETA Warehouse/HUB",
  jobNumber: "job number",
  customerId: "customer",
  agentCharges: "the agent's revenue and collectables",
  agentCost: "the agent's charge",
};

const TARGET_NAMES: Record<OutboxTarget, string> = { trucking: "Trucking", warehouse: "the warehouse", invoicing: "Invoicing" };

/** "Pick-Up Date and Plate number to Trucking" - one part for each module that missed something. */
export function unsentInWords(rows: readonly { target: OutboxTarget; changes: ShipmentChanges }[]): string[] {
  const missed = new Map<OutboxTarget, Set<string>>();
  for (const { target, changes } of rows) {
    const names = missed.get(target) ?? new Set<string>();
    for (const field of Object.keys(changes) as (keyof ShipmentChanges)[]) names.add(FIELD_NAMES[field]);
    missed.set(target, names);
  }
  return [...missed].map(([target, names]) => `${[...names].join(" and ")} to ${TARGET_NAMES[target]}`);
}

/** What a delete that could not be passed on is called. */
export const UNSENT_DELETE = "its deletion to the other modules";
